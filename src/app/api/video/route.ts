import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI, Type } from "@google/genai";
import { VIDEO_TOKEN_COST } from "@/lib/music-tokens";
import { checkAndDeductTokens, refundTokens } from "@/lib/token-wallet";
import { buildCharacterContextBlock } from "@/lib/character-lore";
import { persistDataUrlToStorage } from "@/lib/media-storage";
import {
  checkMemoryRateLimit,
  isAuthorizedHfHost,
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  readResponseBytesLimited,
  RequestValidationError,
  safeFetchRemoteBytes,
} from "@/lib/security";

const ALLOWED_VIDEO_REMOTE_HOSTS = [
  ".hf.space",
  ".huggingface.co",
  ".pollinations.ai",
  ".supabase.co",
];

const ALLOWED_KEYFRAME_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

// Allow long GPU video synthesis (Keyframe + Wan 2.2 I2V + Gemini TTS) on Vercel.
export const maxDuration = 300;

export type VideoScene = {
  label: string;
  camera: string;
  prompt: string;
  keyframePrompt?: string;
};

export type VideoClip = {
  url: string;
  duration: number;
  label: string;
};

export type VideoDirectorPack = {
  title: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  totalDuration?: number;
  hook: string;
  motionPrompt: string;
  keyframePrompt?: string;
  scenes: VideoScene[];
  voiceover: string;
  spokenDialogue?: string;
  caption: string;
};

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
  video?: string;
  audio?: string;
  keyframe?: string;
  keyframes?: string[];
  clips?: VideoClip[];
  videoPack?: VideoDirectorPack;
};

type VideoRatio = "16:9" | "9:16" | "1:1";

const LTX_DIMENSIONS: Record<VideoRatio, { height: number; width: number }> = {
  "16:9": { height: 512, width: 704 },
  "9:16": { height: 704, width: 512 },
  "1:1": { height: 512, width: 512 },
};

const ZIMAGE_RESOLUTIONS: Record<VideoRatio, string> = {
  "16:9": "1280x720 ( 16:9 )",
  "9:16": "720x1280 ( 9:16 )",
  "1:1": "1024x1024 ( 1:1 )",
};

const SHERU_CHARACTER_LORE =
  "Sheru Bhai — a muscular anthropomorphic white lion humanoid with a full thick white mane, wearing a tailored crisp white luxury suit jacket and matching white trousers over a white t-shirt, dark black sunglasses, layered heavy gold chain necklaces, and a gold luxury wristwatch on his left wrist";

function detectVideoRatio(prompt: string, fallback: VideoRatio): VideoRatio {
  if (
    /\b9\s*:\s*16\b|\b(shorts?|reels?|tiktok|vertical|status|story)\b/i.test(
      prompt
    )
  ) {
    return "9:16";
  }
  if (
    /\b16\s*:\s*9\b|\b(youtube|widescreen|cinema|cinematic|landscape|horizontal)\b/i.test(
      prompt
    )
  ) {
    return "16:9";
  }
  if (/\b1\s*:\s*1\b|\bsquare\b/i.test(prompt)) {
    return "1:1";
  }
  return fallback;
}

function detectDurationSeconds(prompt: string, fallback: number): number {
  const m = prompt.match(/\b(\d{1,2})[\s-]*(?:s|sec|secs|second|seconds)\b/i);
  const raw = m ? Number(m[1]) : fallback;
  if (!Number.isFinite(raw)) return Math.min(20, Math.max(1, fallback));
  return Math.min(20, Math.max(1, Math.round(raw)));
}

type VoiceLang = "hindi" | "english" | "mute";

function detectVoiceLang(prompt: string, requested?: unknown): VoiceLang {
  if (requested === "mute" || /\b(no\s+voice|mute|silent|without\s+voice|bina\s+awaaz)\b/i.test(prompt)) {
    return "mute";
  }
  if (requested === "english") return "english";
  if (requested === "hindi") return "hindi";
  if (/\b(in\s+english|english\s+voice|english\s+mein|speak\s+english)\b/i.test(prompt)) {
    return "english";
  }
  if (
    /[\u0900-\u097F]/.test(prompt) ||
    /\b(hindi|urdu|hinglish|bolo|bolta|bolti|bol\s*rha|bol\s*raha|bol\s*rahe|kahe|kehe|awaaz|voice\s+in\s+hindi|sheru|bhai|duniya|mera|hamara|khareed|khareedunga|kar\s+raha|ke\s+liye|ki\s+tarah|mujha|mujhe|yaar|dost)\b/i.test(
      prompt
    )
  ) {
    return "hindi";
  }
  return "english";
}

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function parseDataUrl(dataUrl: string) {
  const match = dataUrl.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match) return null;
  return {
    mimeType:
      match[1].toLowerCase() === "image/jpg"
        ? "image/jpeg"
        : match[1].toLowerCase(),
    data: match[2],
  };
}

function buildFallbackPack(
  rawPrompt: string,
  aspectRatio: VideoRatio,
  totalDuration: number,
  sceneCount: number,
  voiceLang: VoiceLang
): VideoDirectorPack {
  const { matched, styleHint } = buildCharacterContextBlock(rawPrompt);
  const isDeity = matched.some((m) => m.category === "deity");
  const isAnime = matched.some((m) => m.category === "anime");
  const isSheru = /\bsheru|shero\b/i.test(rawPrompt);
  const isJetOrAirport = /\b(jet|airport|plane|auction)\b/i.test(rawPrompt);

  const keyframePrompt =
    isSheru && isJetOrAirport
      ? `Photorealistic 8K cinematic live-action movie still of ${SHERU_CHARACTER_LORE}, standing confidently inside a grand golden-chandelier luxury auction ballroom with a glittering diamond private jet behind him and suited anthropomorphic VIP onlookers watching, dramatic spotlighting, shallow depth of field`
      : matched.length > 0
        ? `${matched.map((m) => m.visualSpec).join(" alongside ")}, scene: ${rawPrompt}, ${styleHint}`
        : `Photorealistic 8K cinematic live-action still depicting ${rawPrompt}, dramatic studio rim lighting, sharp textures, vivid atmosphere, luxury film grading`;

  const motionPrompt = isDeity
    ? `${matched.map((m) => m.name).join(" and ")} radiates serene divine golden light as petals float gently and sacred aura shimmers in slow cinematic camera dolly, ${styleHint}`
    : isAnime
      ? `${matched.map((m) => m.name).join(" and ")} turns smoothly toward the camera as signature energy flares dynamically around them, smooth 2D studio anime camera orbit`
      : isSheru
        ? `Sheru Bhai the white lion boss in crisp white suit and black sunglasses gestures boldly and speaks with charismatic swagger as suited VIPs react in shock, dramatic chandelier spotlights sweeping behind him, smooth cinematic tracking push`
        : `Smooth fluid cinematic camera dolly push into ${rawPrompt}, realistic natural motion, subtle atmospheric particles, crisp subject stability`;

  const neededScenes = Math.max(1, sceneCount);
  const cameras = [
    "Medium hero push-in + dramatic spotlight",
    "Dynamic side tracking shot",
    "Wide luxury reveal + smooth crane orbit",
    "Low-angle boss slow-motion finale",
  ];
  const fallbackScenes: VideoScene[] = Array.from(
    { length: neededScenes },
    (_, idx) => {
      const startSec = idx * 5;
      const endSec = Math.min(totalDuration, (idx + 1) * 5);
      return {
        label: `Scene ${idx + 1} (${startSec}–${endSec > startSec ? endSec : startSec + 5}s)`,
        camera: cameras[idx % cameras.length],
        prompt: `${motionPrompt}, continuous shot ${idx + 1}, ${cameras[idx % cameras.length]}`,
        keyframePrompt: `${keyframePrompt}, shot angle variation ${idx + 1}: ${cameras[idx % cameras.length]}`,
      };
    }
  );

  const spokenDialogue =
    voiceLang === "mute"
      ? ""
      : voiceLang === "hindi"
        ? isSheru
          ? isJetOrAirport
            ? "पूरा जेट, पूरा एयरपोर्ट, और यह पूरा ऑक्शन आज से शेरू भाई का है!"
            : "सीन देखो भाई, जहां शेरू भाई खड़ा होता है वहीं से लाइन शुरू होती है!"
          : rawPrompt.slice(0, 140)
        : isSheru
          ? "Watch closely — from today, this entire airport and jet belong to Sheru Bhai!"
          : rawPrompt.slice(0, 140);

  return {
    title: rawPrompt.slice(0, 60) || "AI Video",
    aspectRatio,
    totalDuration,
    hook: `0–3s Hook: Instant cinematic reveal (${totalDuration}s ${aspectRatio}).`,
    motionPrompt,
    keyframePrompt,
    scenes: fallbackScenes,
    spokenDialogue,
    voiceover: spokenDialogue
      ? `"${spokenDialogue}" [SFX: Cinematic ambient audio]`
      : "Silent cinematic visual [SFX: None]",
    caption: `${rawPrompt.slice(0, 80)} #ASTRIONAI #GoogleFlow #AIVideo`,
  };
}

async function buildDirectorPack(
  rawPrompt: string,
  aspectRatio: VideoRatio,
  totalDuration: number,
  sceneCount: number,
  voiceLang: VoiceLang,
  geminiKey: string,
  parsedImage: { mimeType: string; data: string } | null
): Promise<VideoDirectorPack> {
  const fallbackPack = buildFallbackPack(
    rawPrompt,
    aspectRatio,
    totalDuration,
    sceneCount,
    voiceLang
  );

  if (!geminiKey) {
    return fallbackPack;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const modelsToTry = Array.from(
      new Set([
        primaryModel,
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.6-flash",
      ])
    );

    const { styleHint, specText } = buildCharacterContextBlock(rawPrompt);

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    if (parsedImage) {
      parts.push({ inlineData: parsedImage });
    }
    const voiceRule =
      voiceLang === "mute"
        ? "Return empty string for spokenDialogue."
        : voiceLang === "hindi"
          ? "Write spokenDialogue in natural expressive HINDI using Devanagari script (हिंदी में, e.g. 'अरे सुनो भाई...')! If the user wrote specific dialogue/lines they want spoken in the prompt, translate/preserve their EXACT intended dialogue cleanly in Hindi!"
          : "Write spokenDialogue in crisp natural ENGLISH! If the user wrote specific dialogue/lines they want spoken in the prompt, preserve their EXACT intended lines cleanly!";

    parts.push({
      text: `Build a ${totalDuration}-second Google Flow / Veo style AI video production plan for user request: "${rawPrompt}". Aspect ratio: ${aspectRatio}. Required medium: ${styleHint}. Generate ${Math.max(1, sceneCount)} sequential scenes that continue seamlessly.\n\nVOICE REQUIREMENT (${voiceLang.toUpperCase()}): ${voiceRule}${
        specText
          ? `\n\nSTRICT CHARACTER / DEITY VISUAL SPECS (preserve each character distinctly with ZERO trait mixing):\n${specText}`
          : ""
      }${
        parsedImage
          ? "\nAn input reference image is attached — describe the exact subject, outfit, and setting from that image so the video animates it faithfully."
          : ""
      }`,
    });

    const directorDeadline = Date.now() + 6500;
    for (const model of modelsToTry) {
      const remainingMs = directorDeadline - Date.now();
      if (remainingMs <= 800) break;
      try {
        const result = await Promise.race([
          ai.models.generateContent({
            model,
            contents: [{ role: "user", parts }],
            config: {
              systemInstruction: `You are ASTRION AI Film Director matching Google Flow / Veo 3 quality. Return strict JSON:
- title: Short catchy title.
- hook: 1 concise sentence explaining the visual hook.
- keyframePrompt: Ultra-detailed English prompt (under 65 words) for generating a photorealistic 8K cinematic first frame image. CRITICAL CHARACTER RULE: Whenever the prompt mentions Sheru / Sheru Bhai / Shero, depict him EXACTLY as ${SHERU_CHARACTER_LORE} in photorealistic live-action 8K cinema style (NOT a cartoon cat!), optionally accompanied by suited anthropomorphic animals in dramatic luxury lighting. For anime (e.g. Gojo), use crisp modern 2D MAPPA cel animation. For everything else, use photorealistic 8K live-action cinema with DSLR lens detail. Never include text/watermark instructions.
- motionPrompt: Pure English motion/camera instruction (under 45 words) describing how the subject moves, gestures, speaks, and how the camera moves smoothly without morphing artifacts.
- scenes: Array of sequential scenes, each with label, camera, prompt (motion direction), and keyframePrompt (visual description keeping the exact same character/outfit in a progressing camera angle).
- spokenDialogue: 1 natural punchy spoken line (under 20 words, clean plain speech with NO brackets, NO "VO:" prefix, NO "[SFX]" labels) matching user language (Roman Urdu / Hindi for Sheru Bhai or Urdu/Hindi prompts, English for English prompts).
- voiceover: Formatted dialogue + [SFX] description for display.
- caption: Short social caption with hashtags.`,
              temperature: 0.6,
              maxOutputTokens: 1600,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  hook: { type: Type.STRING },
                  keyframePrompt: { type: Type.STRING },
                  motionPrompt: { type: Type.STRING },
                  scenes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        camera: { type: Type.STRING },
                        prompt: { type: Type.STRING },
                        keyframePrompt: { type: Type.STRING },
                      },
                      required: ["label", "camera", "prompt", "keyframePrompt"],
                    },
                  },
                  spokenDialogue: { type: Type.STRING },
                  voiceover: { type: Type.STRING },
                  caption: { type: Type.STRING },
                },
                required: [
                  "title",
                  "hook",
                  "keyframePrompt",
                  "motionPrompt",
                  "scenes",
                  "spokenDialogue",
                  "voiceover",
                  "caption",
                ],
              },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Director timeout")), Math.min(5500, remainingMs))
          ),
        ]);

        const rawJson = result.text?.trim();
        if (!rawJson) continue;
        const parsed = JSON.parse(rawJson) as Partial<VideoDirectorPack>;
        const needed = Math.max(1, sceneCount);
        const parsedScenes: VideoScene[] =
          Array.isArray(parsed.scenes) && parsed.scenes.length > 0
            ? parsed.scenes.slice(0, 4).map((s, idx) => ({
                label: String(s.label || `Scene ${idx + 1}`).trim(),
                camera: String(s.camera || "Cinematic motion").trim(),
                prompt: String(
                  s.prompt || parsed.motionPrompt || fallbackPack.motionPrompt
                ).trim(),
                keyframePrompt: String(
                  s.keyframePrompt ||
                    parsed.keyframePrompt ||
                    fallbackPack.keyframePrompt
                ).trim(),
              }))
            : [];

        while (parsedScenes.length < needed) {
          parsedScenes.push(fallbackPack.scenes[parsedScenes.length] || fallbackPack.scenes[0]);
        }

        const cleanSpoken = String(
          parsed.spokenDialogue || fallbackPack.spokenDialogue || ""
        )
          .replace(/\[[^\]]*\]/g, "")
          .replace(/^(VO|Voiceover)\s*[:\-]\s*/i, "")
          .trim();

        return {
          title: String(parsed.title || fallbackPack.title).trim(),
          aspectRatio,
          totalDuration,
          hook: String(parsed.hook || fallbackPack.hook).trim(),
          keyframePrompt: String(
            parsed.keyframePrompt || fallbackPack.keyframePrompt
          ).trim(),
          motionPrompt: String(
            parsed.motionPrompt || fallbackPack.motionPrompt
          ).trim(),
          scenes: parsedScenes,
          spokenDialogue: cleanSpoken,
          voiceover: String(parsed.voiceover || fallbackPack.voiceover).trim(),
          caption: String(parsed.caption || fallbackPack.caption).trim(),
        };
      } catch (err) {
        console.warn(`Video director model ${model} failed:`, err);
      }
    }
  } catch (err) {
    console.warn("Director pack fallback:", err);
  }

  // Backup LLM Director Pack via Pollinations when Gemini is experiencing 503 spikes.
  try {
    const polRes = await fetch("https://text.pollinations.ai/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai",
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              'Return ONLY valid JSON with shape {"title": string, "hook": string, "keyframePrompt": string, "motionPrompt": string, "scenes": [{"label": string, "camera": string, "prompt": string, "keyframePrompt": string}], "spokenDialogue": string, "voiceover": string, "caption": string}. Write keyframePrompt and motionPrompt in vivid English.',
          },
          {
            role: "user",
            content: `Create a ${totalDuration}s ${aspectRatio} AI video plan (${Math.max(1, sceneCount)} scenes) for: ${rawPrompt}. Voice language: ${voiceLang}.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (polRes.ok) {
      const polJson = (await polRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = polJson.choices?.[0]?.message?.content?.trim() || "";
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Partial<VideoDirectorPack>;
        const needed = Math.max(1, sceneCount);
        const parsedScenes: VideoScene[] =
          Array.isArray(parsed.scenes) && parsed.scenes.length > 0
            ? parsed.scenes.slice(0, 4).map((s, idx) => ({
                label: String(s.label || `Scene ${idx + 1}`).trim(),
                camera: String(s.camera || "Cinematic motion").trim(),
                prompt: String(
                  s.prompt || parsed.motionPrompt || fallbackPack.motionPrompt
                ).trim(),
                keyframePrompt: String(
                  s.keyframePrompt ||
                    parsed.keyframePrompt ||
                    fallbackPack.keyframePrompt
                ).trim(),
              }))
            : [];
        while (parsedScenes.length < needed) {
          parsedScenes.push(
            fallbackPack.scenes[parsedScenes.length] || fallbackPack.scenes[0]
          );
        }
        return {
          title: String(parsed.title || fallbackPack.title).trim(),
          aspectRatio,
          totalDuration,
          hook: String(parsed.hook || fallbackPack.hook).trim(),
          keyframePrompt: String(
            parsed.keyframePrompt || fallbackPack.keyframePrompt
          ).trim(),
          motionPrompt: String(
            parsed.motionPrompt || fallbackPack.motionPrompt
          ).trim(),
          scenes: parsedScenes,
          spokenDialogue: String(
            parsed.spokenDialogue || fallbackPack.spokenDialogue || ""
          ).trim(),
          voiceover: String(parsed.voiceover || fallbackPack.voiceover).trim(),
          caption: String(parsed.caption || fallbackPack.caption).trim(),
        };
      }
    }
  } catch (polErr) {
    console.warn("Pollinations director fallback failed:", polErr);
  }

  return fallbackPack;
}

function wrapPcmAsWav(pcmBuf: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

async function generateGeminiTtsAudio(
  spokenText: string,
  voiceLang: VoiceLang,
  geminiKey: string
): Promise<string | null> {
  const cleanText = spokenText.replace(/\[[^\]]*\]/g, "").trim();
  if (!geminiKey || !cleanText || voiceLang === "mute") return null;

  const ttsPrompt =
    voiceLang === "hindi"
      ? `Speak ONLY the following line aloud naturally in a bold, expressive Indian Hindi cinema voice with realistic emotion and zero extra words: ${cleanText}`
      : `Speak ONLY the following line aloud naturally in a bold, expressive cinema narrator voice with crisp pacing and zero extra words: ${cleanText}`;

  for (const [model, timeoutMs] of [
    ["gemini-3.8-flash-tts", 9500],
    ["gemini-2.5-flash-preview-tts", 7500],
  ] as const) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: ttsPrompt }] }],
            generationConfig: { responseModalities: ["AUDIO"] },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        }
      );

      if (!res.ok) {
        console.warn(`TTS ${model} HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      };
      const part = json.candidates?.[0]?.content?.parts?.find(
        (p) => p.inlineData?.data
      );
      if (!part?.inlineData?.data) continue;
      if (part.inlineData.data.length > 6_000_000) continue;
      const rawMime = (part.inlineData.mimeType || "audio/wav").toLowerCase();
      if (rawMime.includes("l16") || rawMime.includes("pcm")) {
        const rateMatch = rawMime.match(/rate=(\d+)/);
        const rate = rateMatch ? Number(rateMatch[1]) : 24000;
        const wavBuf = wrapPcmAsWav(
          Buffer.from(part.inlineData.data, "base64"),
          Number.isFinite(rate) ? rate : 24000
        );
        return `data:audio/wav;base64,${wavBuf.toString("base64")}`;
      }
      return `data:${part.inlineData.mimeType || "audio/wav"};base64,${part.inlineData.data}`;
    } catch (err) {
      console.warn(`TTS model ${model} failed:`, err);
    }
  }
  return null;
}

async function generateKeyframeUrl(
  prompt: string,
  aspectRatio: VideoRatio,
  hfToken?: string
): Promise<string | null> {
  const spaceBase = "https://tongyi-mai-z-image-turbo.hf.space";
  const attempt = async (token?: string) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const startRes = await fetch(`${spaceBase}/gradio_api/call/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        data: [prompt, ZIMAGE_RESOLUTIONS[aspectRatio], 42, 9, 3, true, []],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!startRes.ok) {
      throw new Error(`Z-Image-Turbo init HTTP ${startRes.status}`);
    }
    const { event_id } = (await startRes.json()) as { event_id?: string };
    if (!event_id) {
      throw new Error("Z-Image-Turbo missing event_id");
    }
    const resultRes = await fetch(
      `${spaceBase}/gradio_api/call/generate/${event_id}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(35_000),
      }
    );
    if (!resultRes.ok) {
      throw new Error(`Z-Image-Turbo stream HTTP ${resultRes.status}`);
    }
    const sse = await resultRes.text();
    const match = sse.match(/"url":\s*"([^"]+)"/);
    return match?.[1] || null;
  };

  try {
    const url = await attempt(undefined);
    if (url) return url;
  } catch (err) {
    console.warn("Keyframe anonymous Z-Image failed:", err);
  }
  if (hfToken) {
    try {
      const authUrl = await attempt(hfToken);
      if (authUrl) return authUrl;
    } catch (err) {
      console.warn("Keyframe auth Z-Image failed:", err);
    }
  }

  // Backup Keyframe: FLUX.1-schnell HF Spaces (crisp, zero-watermark).
  const fluxDims: Record<VideoRatio, { width: number; height: number }> = {
    "16:9": { width: 1024, height: 576 },
    "9:16": { width: 576, height: 1024 },
    "1:1": { width: 1024, height: 1024 },
  };
  const dims = fluxDims[aspectRatio];
  const seed = Math.floor(Math.random() * 1_000_000);
  for (const fluxBase of [
    "https://black-forest-labs-flux-1-schnell.hf.space",
    "https://evalstate-flux1-schnell.hf.space",
  ]) {
    try {
      const startRes = await fetch(`${fluxBase}/gradio_api/call/infer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: [prompt, seed, true, dims.width, dims.height, 4],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!startRes.ok) continue;
      const { event_id } = (await startRes.json()) as { event_id?: string };
      if (!event_id) continue;
      const sseRes = await fetch(`${fluxBase}/gradio_api/call/infer/${event_id}`, {
        signal: AbortSignal.timeout(35_000),
      });
      if (!sseRes.ok) continue;
      const sse = await sseRes.text();
      const match = sse.match(/"url":\s*"([^"]+)"/);
      if (match?.[1]) return match[1];
    } catch (fluxErr) {
      console.warn(`Backup keyframe ${fluxBase} failed:`, fluxErr);
    }
  }
  return null;
}

async function resolveImageBytes(
  keyframeUrl: string,
  imageDataUrl: string,
  hfToken?: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (imageDataUrl) {
    const parsed = parseDataUrl(imageDataUrl);
    if (parsed) {
      return {
        buffer: Buffer.from(parsed.data, "base64"),
        mimeType: parsed.mimeType,
      };
    }
  }

  if (keyframeUrl && keyframeUrl.startsWith("https://")) {
    const safeHeaders =
      hfToken && isAuthorizedHfHost(keyframeUrl)
        ? { Authorization: `Bearer ${hfToken}` }
        : undefined;
    const { buffer, contentType } = await safeFetchRemoteBytes(keyframeUrl, {
      maxBytes: 10 * 1024 * 1024,
      timeoutMs: 18_000,
      headers: safeHeaders,
      authHostSuffixes: [".hf.space", ".huggingface.co"],
    });
    if (!ALLOWED_KEYFRAME_IMAGE_MIMES.has(contentType)) {
      throw new RequestValidationError(
        "Keyframe URL must return a PNG, JPEG, WebP, or GIF image.",
        400
      );
    }
    return {
      buffer,
      mimeType: contentType === "image/jpg" ? "image/jpeg" : contentType,
    };
  }
  return null;
}

async function fetchVideoAsResult(
  videoUrl: string,
  provider: string,
  headers?: Record<string, string>
): Promise<{ video: string; provider: string }> {
  const { buffer, contentType, finalUrl } = await safeFetchRemoteBytes(
    videoUrl,
    {
      maxBytes: 25 * 1024 * 1024,
      timeoutMs: 25_000,
      allowedHostSuffixes: ALLOWED_VIDEO_REMOTE_HOSTS,
      authHostSuffixes: [".hf.space", ".huggingface.co", ".pollinations.ai"],
      headers,
    }
  );

  if (
    !contentType.startsWith("video/") &&
    !contentType.includes("octet-stream")
  ) {
    throw new Error(`Unexpected video content-type: ${contentType}`);
  }

  if (buffer.length > 0 && buffer.length <= 20_000_000) {
    const mime = contentType.startsWith("video/") ? contentType : "video/mp4";
    return {
      video: `data:${mime};base64,${buffer.toString("base64")}`,
      provider,
    };
  }

  return { video: finalUrl, provider };
}

async function uploadGradioImage(
  spaceBase: string,
  imageBuffer: Buffer,
  mimeType: string,
  hfToken?: string
) {
  const ext = mimeType.includes("png")
    ? "png"
    : mimeType.includes("webp")
      ? "webp"
      : "jpg";
  const form = new FormData();
  form.append(
    "files",
    new Blob([new Uint8Array(imageBuffer)], { type: mimeType }),
    `keyframe.${ext}`
  );

  const upRes = await fetch(`${spaceBase}/gradio_api/upload`, {
    method: "POST",
    headers: hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined,
    body: form,
    signal: AbortSignal.timeout(18_000),
  });
  if (!upRes.ok) {
    throw new Error(`Gradio upload failed HTTP ${upRes.status}`);
  }
  const uploaded = (await upRes.json()) as string[];
  if (!uploaded?.[0]) {
    throw new Error("Gradio upload returned no file path.");
  }
  return {
    path: uploaded[0],
    url: `${spaceBase}/gradio_api/file=${uploaded[0]}`,
    orig_name: `keyframe.${ext}`,
    mime_type: mimeType,
    size: imageBuffer.length,
    is_stream: false,
    meta: { _type: "gradio.FileData" },
  };
}

async function generateWithWan22(
  spaceBase: string,
  endpoint: string,
  prompt: string,
  imageBuffer: Buffer,
  mimeType: string,
  clipDurationSec: number,
  isR3gmVariant: boolean,
  hfToken?: string
): Promise<{ video: string; provider: string }> {
  const fileObj = await uploadGradioImage(
    spaceBase,
    imageBuffer,
    mimeType,
    hfToken
  );
  const safeDur = Math.min(5, Math.max(2, clipDurationSec));
  const negativePrompt =
    "blurry, distorted face, extra limbs, static frame, jittery, morphing, watermark, text, subtitles, worst quality, low resolution";

  const payloadData = isR3gmVariant
    ? [
        fileObj,
        null,
        prompt,
        4,
        negativePrompt,
        safeDur,
        1,
        1,
        Math.floor(Math.random() * 1_000_000),
        true,
        6,
        "UniPCMultistep",
        3,
        16,
        true,
        false,
        false,
      ]
    : [
        fileObj,
        prompt,
        4,
        negativePrompt,
        safeDur,
        1,
        1,
        Math.floor(Math.random() * 1_000_000),
        true,
      ];

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  const startRes = await fetch(`${spaceBase}/gradio_api/call/${endpoint}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data: payloadData }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!startRes.ok) {
    throw new Error(`Wan 2.2 init HTTP ${startRes.status}`);
  }
  const { event_id } = (await startRes.json()) as { event_id?: string };
  if (!event_id) {
    throw new Error("Wan 2.2 returned no event_id.");
  }

  const resultRes = await fetch(
    `${spaceBase}/gradio_api/call/${endpoint}/${event_id}`,
    {
      headers: hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined,
      signal: AbortSignal.timeout(110_000),
    }
  );
  if (!resultRes.ok) {
    throw new Error(`Wan 2.2 stream HTTP ${resultRes.status}`);
  }

  const sse = await resultRes.text();
  if (sse.includes("event: error")) {
    throw new Error("Wan 2.2 inference/quota error.");
  }

  const urlMatch = sse.match(/"url":\s*"([^"]+)"/);
  const videoUrl = urlMatch?.[1];
  if (!videoUrl) {
    throw new Error("Wan 2.2 returned no video URL.");
  }

  return fetchVideoAsResult(
    videoUrl,
    isR3gmVariant ? "hf-space:wan2.2-r3gm" : "hf-space:wan2.2-faster",
    hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined
  );
}

async function generateAndPersistKeyframe(
  kfPrompt: string,
  aspectRatio: VideoRatio,
  userId: string,
  hfToken?: string,
  pollinationsKey?: string
): Promise<string | null> {
  if (pollinationsKey) {
    const dims =
      aspectRatio === "16:9"
        ? { width: 1280, height: 720 }
        : aspectRatio === "9:16"
          ? { width: 720, height: 1280 }
          : { width: 1024, height: 1024 };
    const seed = Math.floor(Math.random() * 1_000_000);
    for (const model of ["zimage", "flux"]) {
      try {
        const res = await fetch(
          `https://gen.pollinations.ai/image/${encodeURIComponent(
            kfPrompt
          )}?model=${model}&width=${dims.width}&height=${dims.height}&nologo=true&seed=${seed}`,
          {
            headers: {
              Accept: "image/*",
              Authorization: `Bearer ${pollinationsKey}`,
            },
            signal: AbortSignal.timeout(18_000),
          }
        );
        if (!res.ok) continue;
        const ct = (res.headers.get("content-type") || "image/jpeg")
          .split(";")[0]
          .trim()
          .toLowerCase();
        if (!ALLOWED_KEYFRAME_IMAGE_MIMES.has(ct)) continue;
        const buf = await readResponseBytesLimited(res, 12 * 1024 * 1024);
        if (buf.length < 15_000) continue;
        const dataUrl = `data:${ct};base64,${buf.toString("base64")}`;
        return await persistDataUrlToStorage(dataUrl, userId, "images");
      } catch (err) {
        console.warn(`Pollinations keyframe (${model}) fallback:`, err);
      }
    }
  }

  const rawUrl = await generateKeyframeUrl(kfPrompt, aspectRatio, hfToken);
  if (!rawUrl) return null;
  if (!isAuthorizedHfHost(rawUrl)) return null;
  try {
    const kfImg = await resolveImageBytes(rawUrl, "", hfToken);
    if (kfImg && kfImg.buffer.length > 0) {
      const kfDataUrl = `data:${kfImg.mimeType};base64,${kfImg.buffer.toString("base64")}`;
      return await persistDataUrlToStorage(kfDataUrl, userId, "images");
    }
  } catch (err) {
    console.warn("Keyframe storage persist skipped:", err);
  }
  return rawUrl;
}

async function generateWithLtxSpace(
  prompt: string,
  aspectRatio: VideoRatio,
  clipDurationSec: number,
  hfToken?: string
): Promise<{ video: string; provider: string }> {
  const spaceBase = "https://lightricks-ltx-video-distilled.hf.space";
  const dims = LTX_DIMENSIONS[aspectRatio];
  const safeDur = Math.min(5, Math.max(1, clipDurationSec));
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  const startRes = await fetch(`${spaceBase}/gradio_api/call/text_to_video`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      data: [
        prompt,
        "worst quality, inconsistent motion, blurry, jittery, distorted, watermark, text",
        null,
        null,
        dims.height,
        dims.width,
        "text-to-video",
        safeDur,
        9,
        Math.floor(Math.random() * 1_000_000),
        true,
        1,
        true,
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!startRes.ok) {
    throw new Error(`LTX-Video init HTTP ${startRes.status}`);
  }

  const startData = (await startRes.json()) as { event_id?: string };
  if (!startData.event_id) {
    throw new Error("LTX-Video returned no event_id.");
  }

  const authHeaders = hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined;
  const resultRes = await fetch(
    `${spaceBase}/gradio_api/call/text_to_video/${startData.event_id}`,
    {
      headers: authHeaders,
      signal: AbortSignal.timeout(55_000),
    }
  );

  if (!resultRes.ok) {
    throw new Error(`LTX-Video stream HTTP ${resultRes.status}`);
  }

  const sseText = await resultRes.text();
  if (sseText.includes("event: error")) {
    throw new Error("LTX-Video inference error.");
  }

  const urlMatch = sseText.match(/"url":\s*"([^"]+)"/);
  const videoUrl = urlMatch?.[1];
  if (!videoUrl) {
    throw new Error("LTX-Video returned no video URL.");
  }

  return fetchVideoAsResult(
    videoUrl,
    hfToken ? "hf-space:ltx-video-auth" : "hf-space:ltx-video",
    authHeaders
  );
}

async function generateWithPollinationsVideo(
  prompt: string,
  aspectRatio: VideoRatio,
  clipDurationSec: number,
  pollinationsKey: string
): Promise<{ video: string; provider: string }> {
  const seed = Math.floor(Math.random() * 1_000_000);
  const safeDur = Math.min(10, Math.max(1, clipDurationSec));
  const url = `https://gen.pollinations.ai/image/${encodeURIComponent(
    prompt
  )}?model=wan-fast&duration=${safeDur}&aspectRatio=${encodeURIComponent(
    aspectRatio
  )}&nologo=true&seed=${seed}`;

  return fetchVideoAsResult(url, "pollinations:wan-fast", {
    Authorization: `Bearer ${pollinationsKey}`,
  });
}

async function renderClip(
  motionPrompt: string,
  keyframePrompt: string,
  aspectRatio: VideoRatio,
  clipDurationSec: number,
  hfToken: string,
  pollinationsKey: string,
  keyframeUrl: string,
  imageData: string
): Promise<{ video: string; provider: string } | null> {
  if (pollinationsKey) {
    try {
      return await generateWithPollinationsVideo(
        motionPrompt,
        aspectRatio,
        clipDurationSec,
        pollinationsKey
      );
    } catch (err) {
      console.warn("Pollinations video fallback triggered:", err);
    }
  }

  // Primary Google-Flow-grade path: Crisp Keyframe -> Wan 2.2 AOTI I2V.
  let img = await resolveImageBytes(keyframeUrl, imageData, hfToken);
  if (!img && keyframePrompt) {
    const freshUrl = await generateKeyframeUrl(
      keyframePrompt,
      aspectRatio,
      hfToken
    );
    if (freshUrl) {
      img = await resolveImageBytes(freshUrl, "", hfToken);
    }
  }

  if (img) {
    for (const [space, r3gm] of [
      ["https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space", false],
      ["https://r3gm-wan2-2-fp8da-aoti-preview.hf.space", true],
    ] as const) {
      // Try anonymous public ZeroGPU first, then HF token if needed.
      for (const tok of [undefined, hfToken || undefined]) {
        if (tok === undefined && space === undefined) continue;
        try {
          return await generateWithWan22(
            space,
            "generate_video",
            motionPrompt,
            img.buffer,
            img.mimeType,
            clipDurationSec,
            r3gm,
            tok
          );
        } catch (err) {
          console.warn(
            `Wan 2.2 (${space}, auth=${Boolean(tok)}) failed:`,
            err
          );
          if (!hfToken) break;
        }
      }
    }
  }

  // Final fallback: LTX-Video T2V.
  try {
    return await generateWithLtxSpace(
      keyframePrompt || motionPrompt,
      aspectRatio,
      clipDurationSec
    );
  } catch (err) {
    console.warn("LTX-Video anonymous failed:", err);
    if (hfToken) {
      try {
        return await generateWithLtxSpace(
          keyframePrompt || motionPrompt,
          aspectRatio,
          clipDurationSec,
          hfToken
        );
      } catch (authErr) {
        console.warn("LTX-Video HF token fallback failed:", authErr);
      }
    }
  }

  return null;
}

export async function POST(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!token) {
      return errorResponse("Please sign in first.", 401);
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !publishableKey) {
      return errorResponse("Database configuration is missing.", 500);
    }

    const body = await readJsonBodySafe(request, 6 * 1024 * 1024);
    const rawPrompt = String(body.prompt || "")
      .replace(/^(?:\[Video(?:\s*·\s*\d+s)?\]\s*)+/gi, "")
      .trim();
    const chatId = body.chatId ? String(body.chatId) : null;
    const rawImageData = typeof body.imageData === "string" ? body.imageData.trim() : "";
    const remoteImageUrl = rawImageData.startsWith("https://") ? rawImageData : "";
    const imageData = remoteImageUrl ? "" : rawImageData;
    const keyframeUrlInput =
      typeof body.keyframeUrl === "string" && body.keyframeUrl.trim()
        ? body.keyframeUrl.trim()
        : remoteImageUrl;
    const stage =
      body.stage === "prepare" || body.stage === "render"
        ? (body.stage as "prepare" | "render")
        : body.extendScene
          ? "render"
          : "full";
    const sceneIndex = Number.isInteger(body.sceneIndex)
      ? Math.max(0, Math.min(3, Number(body.sceneIndex)))
      : 0;
    const clipPromptOverride =
      typeof body.clipPrompt === "string" ? body.clipPrompt.trim().slice(0, 1500) : "";
    const keyframePromptOverride =
      typeof body.keyframePrompt === "string"
        ? body.keyframePrompt.trim().slice(0, 1500)
        : "";
    const sceneLabelOverride =
      typeof body.sceneLabel === "string" ? body.sceneLabel.trim().slice(0, 120) : "";

    const requestedRatio: VideoRatio =
      body.aspectRatio === "9:16" ||
      body.aspectRatio === "1:1" ||
      body.aspectRatio === "16:9"
        ? body.aspectRatio
        : "16:9";
    const aspectRatio = detectVideoRatio(rawPrompt, requestedRatio);
    const requestedDuration = Math.min(
      20,
      Math.max(1, Math.round(Number(body.duration) || 5))
    );
    const totalDuration =
      stage === "render"
        ? requestedDuration
        : detectDurationSeconds(rawPrompt, requestedDuration);
    const sceneCount = Math.min(4, Math.max(1, Math.ceil(totalDuration / 5)));
    const clipDuration = Math.min(
      5,
      Math.max(1, Number(body.clipDuration) || (sceneIndex === sceneCount - 1
        ? Math.max(1, totalDuration - sceneIndex * 5)
        : Math.min(5, totalDuration)))
    );

    if (
      (stage !== "render" && !rawPrompt && !imageData && !clipPromptOverride) ||
      (stage === "render" &&
        !rawPrompt &&
        !clipPromptOverride &&
        !imageData &&
        !keyframeUrlInput) ||
      rawPrompt.length > 2000
    ) {
      return errorResponse("Video prompt must be 1–2000 characters.", 400);
    }

    if (imageData && imageData.length > 5_500_000) {
      return errorResponse("Attached image is too large (max ~4 MB).", 400);
    }

    const parsedImage = imageData ? parseDataUrl(imageData) : null;
    if (imageData && !parsedImage) {
      return errorResponse("Unsupported image format.", 400);
    }

    if (chatId && !isValidUuid(chatId)) {
      return errorResponse("Invalid conversation ID.", 400);
    }

    const prompt =
      rawPrompt || clipPromptOverride || "Animate this image with cinematic motion";
    const voiceLang = detectVoiceLang(prompt, body.voiceLang);

    const supabase = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }
    if (isUserAccountBanned(authData.user)) {
      return errorResponse("This account has been suspended.", 403);
    }

    if (stage === "render") {
      const renderBurst = checkMemoryRateLimit(
        `video-render:${authData.user.id}`,
        12,
        60_000
      );
      if (!renderBurst.allowed) {
        return errorResponse(
          "Too many scene render requests. Please wait a few seconds.",
          429
        );
      }
    }

    // Consume rate-limit once per video job (prepare/full); render chunks are rate-limited above.
    const shouldConsumeQuota = stage !== "render";
    const [
      { data: allowed, error: quotaError },
      { data: conversation, error: conversationError },
    ] = await Promise.all([
      shouldConsumeQuota
        ? supabase.rpc("consume_ai_request")
        : Promise.resolve({ data: true, error: null }),
      chatId
        ? supabase
            .from("conversations")
            .select("id, messages")
            .eq("id", chatId)
            .eq("user_id", authData.user.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (quotaError) {
      console.error("Video rate limit RPC error:", quotaError);
      return errorResponse("Usage protection is unavailable.", 503);
    }

    if (!allowed) {
      return errorResponse(
        "You've reached 10 AI requests per minute. Please wait.",
        429
      );
    }

    if (conversationError) {
      console.error(conversationError);
      return errorResponse("Could not load conversation.", 500);
    }

    if (chatId && !conversation) {
      return errorResponse("Conversation not found.", 404);
    }

    const history: Message[] =
      conversation && Array.isArray(conversation.messages)
        ? conversation.messages
        : [];

    if (history.length >= 100) {
      return errorResponse("Conversation limit reached.", 400);
    }

    // Charge 20 tokens once per video job (on prepare / legacy full call; scene renders are included).
    const tokenCharge =
      stage !== "render"
        ? await checkAndDeductTokens(
            authData.user.id,
            authData.user.email,
            VIDEO_TOKEN_COST,
            "create an AI video"
          )
        : null;

    if (tokenCharge && !tokenCharge.ok) {
      return NextResponse.json(
        {
          error: tokenCharge.error,
          code: tokenCharge.code || "INSUFFICIENT_TOKENS",
          tokens: tokenCharge.tokens,
          required: tokenCharge.required,
        },
        { status: tokenCharge.status }
      );
    }

    const geminiKey = process.env.GEMINI_API_KEY || "";
    const hfToken =
      process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || "";
    const pollinationsKey = process.env.POLLINATIONS_API_KEY || "";

    // STAGE 1: PREPARE (Google Flow Director Pack + Multi-Scene Keyframes + Gemini TTS Voiceover).
    if (stage === "prepare") {
      const directorPack = await buildDirectorPack(
        prompt,
        aspectRatio,
        totalDuration,
        sceneCount,
        voiceLang,
        geminiKey,
        parsedImage
      );

      const sceneKeyframePrompts = Array.from(
        { length: sceneCount },
        (_, idx) =>
          directorPack.scenes[idx]?.keyframePrompt ||
          directorPack.keyframePrompt ||
          prompt
      );

      const boundedKeyframesPromise =
        parsedImage || remoteImageUrl
          ? Promise.resolve(remoteImageUrl ? [remoteImageUrl] : [])
          : Promise.race([
              Promise.all(
                sceneKeyframePrompts.map((kfPrompt) =>
                  generateAndPersistKeyframe(
                    kfPrompt,
                    aspectRatio,
                    authData.user.id,
                    hfToken,
                    pollinationsKey
                  ).catch(() => null)
                )
              ).then((urls) => urls.filter((u): u is string => Boolean(u))),
              new Promise<string[]>((resolve) =>
                setTimeout(() => resolve([]), 25_000)
              ),
            ]);

      const [generatedKeyframes, rawAudioUrl, storedUserImage] = await Promise.all([
        boundedKeyframesPromise,
        generateGeminiTtsAudio(
          directorPack.spokenDialogue || directorPack.voiceover || prompt,
          voiceLang,
          geminiKey
        ),
        imageData
          ? persistDataUrlToStorage(imageData, authData.user.id, "images")
          : Promise.resolve(remoteImageUrl),
      ]);

      const keyframes =
        generatedKeyframes.length > 0
          ? generatedKeyframes
          : storedUserImage
            ? [storedUserImage]
            : [];
      const persistedKeyframe = keyframes[0] || null;

      const audioUrl = rawAudioUrl
        ? await persistDataUrlToStorage(rawAudioUrl, authData.user.id, "audio")
        : null;

      const newHistory: Message[] = [
        ...history,
        {
          role: "user",
          content: `[Video · ${totalDuration}s] ${prompt}`,
          ...(storedUserImage ? { image: storedUserImage } : {}),
        },
        {
          role: "assistant",
          content: `Creating ${totalDuration}s AI Video (${aspectRatio}): ${directorPack.title}...`,
          ...(persistedKeyframe ? { keyframe: persistedKeyframe } : {}),
          ...(keyframes.length > 0 ? { keyframes } : {}),
          ...(audioUrl ? { audio: audioUrl } : {}),
          clips: [],
          videoPack: directorPack,
        },
      ];

      let savedChatId = chatId;
      if (savedChatId) {
        const { error } = await supabase
          .from("conversations")
          .update({
            messages: newHistory,
            updated_at: new Date().toISOString(),
          })
          .eq("id", savedChatId)
          .eq("user_id", authData.user.id);
        if (error) {
          console.error(error);
          if (tokenCharge && tokenCharge.ok && tokenCharge.tokensSpent > 0) {
            await refundTokens(
              authData.user.id,
              tokenCharge.walletMeta,
              tokenCharge.previousTokens
            );
          }
          return errorResponse("Could not prepare video session.", 500);
        }
      } else {
        const { data, error } = await supabase
          .from("conversations")
          .insert({
            user_id: authData.user.id,
            title: `🎬 ${directorPack.title.slice(0, 65)}`,
            messages: newHistory,
          })
          .select("id")
          .single();
        if (error || !data) {
          console.error(error);
          if (tokenCharge && tokenCharge.ok && tokenCharge.tokensSpent > 0) {
            await refundTokens(
              authData.user.id,
              tokenCharge.walletMeta,
              tokenCharge.previousTokens
            );
          }
          return errorResponse("Could not create conversation.", 500);
        }
        savedChatId = data.id;
      }

      return NextResponse.json({
        success: true,
        chatId: savedChatId,
        videoPack: directorPack,
        keyframeUrl: persistedKeyframe,
        keyframes,
        audioUrl,
        totalDuration,
        sceneCount,
        ...(tokenCharge && tokenCharge.ok
          ? {
              tokensRemaining: tokenCharge.tokensRemaining,
              tokensSpent: tokenCharge.tokensSpent,
              isInfinite: tokenCharge.isInfinite,
            }
          : {}),
      });
    }

    // STAGE 2: RENDER SCENE CLIP (Wan 2.2 Image-to-Video + Fallbacks) into existing chat message.
    if (stage === "render" && chatId) {
      const clipRes = await renderClip(
        clipPromptOverride || prompt,
        keyframePromptOverride || prompt,
        aspectRatio,
        clipDuration,
        hfToken,
        pollinationsKey,
        keyframeUrlInput,
        imageData
      );

      if (!clipRes) {
        return NextResponse.json(
          {
            error:
              "Cloud video GPU quota is currently busy — rendered smooth motion fallback instead. Tap Regenerate Video later to retry cloud GPU.",
            code: "GPU_BUSY",
          },
          { status: 502 }
        );
      }

      const storedClipUrl = await persistDataUrlToStorage(
        clipRes.video,
        authData.user.id,
        "videos"
      );

      const newClip: VideoClip = {
        url: storedClipUrl,
        duration: clipDuration,
        label: sceneLabelOverride || `Scene ${sceneIndex + 1} (${clipDuration}s)`,
      };

      const updatedHistory = [...history];
      const lastMsg = updatedHistory[updatedHistory.length - 1];
      if (lastMsg && lastMsg.role === "assistant") {
        const existingClips: VideoClip[] = Array.isArray(lastMsg.clips)
          ? lastMsg.clips
          : lastMsg.video
            ? [{ url: lastMsg.video, duration: clipDuration, label: "Scene 1" }]
            : [];
        const nextClips = [...existingClips, newClip];
        const title = lastMsg.videoPack?.title || prompt;
        updatedHistory[updatedHistory.length - 1] = {
          ...lastMsg,
          content: `AI Video (${totalDuration}s · ${aspectRatio}) ready: ${title}`,
          video: nextClips[0]?.url || storedClipUrl,
          clips: nextClips,
        };

        const { error: saveErr } = await supabase
          .from("conversations")
          .update({
            messages: updatedHistory,
            updated_at: new Date().toISOString(),
          })
          .eq("id", chatId)
          .eq("user_id", authData.user.id);

        if (saveErr) {
          console.error("Save rendered clip error:", saveErr);
          return errorResponse("Could not save rendered video clip.", 500);
        }

        return NextResponse.json({
          success: true,
          chatId,
          video: nextClips[0]?.url || storedClipUrl,
          clip: newClip,
          clips: nextClips,
          provider: clipRes.provider,
        });
      }

      return errorResponse("Could not attach scene clip.", 400);
    }

    // LEGACY FULL SINGLE-CALL FALLBACK: Director Pack + Keyframe + TTS + Scene 1 Clip.
    const directorPack = await buildDirectorPack(
      prompt,
      aspectRatio,
      totalDuration,
      sceneCount,
      voiceLang,
      geminiKey,
      parsedImage
    );

    const firstMotionPrompt =
      directorPack.scenes[0]?.prompt || directorPack.motionPrompt;
    const firstKeyframePrompt =
      directorPack.scenes[0]?.keyframePrompt ||
      directorPack.keyframePrompt ||
      prompt;

    const [keyframeUrl, rawAudioUrl, storedUserImage] = await Promise.all([
      parsedImage
        ? Promise.resolve(null)
        : generateKeyframeUrl(firstKeyframePrompt, aspectRatio, hfToken),
      generateGeminiTtsAudio(
        directorPack.spokenDialogue || directorPack.voiceover || prompt,
        voiceLang,
        geminiKey
      ),
      imageData
        ? persistDataUrlToStorage(imageData, authData.user.id, "images")
        : Promise.resolve(""),
    ]);

    const audioUrl = rawAudioUrl
      ? await persistDataUrlToStorage(rawAudioUrl, authData.user.id, "audio")
      : null;

    const generated = await renderClip(
      firstMotionPrompt,
      firstKeyframePrompt,
      aspectRatio,
      clipDuration,
      hfToken,
      pollinationsKey,
      keyframeUrl || "",
      imageData
    );

    const storedLegacyVideo = generated
      ? await persistDataUrlToStorage(generated.video, authData.user.id, "videos")
      : null;

    const initialClips: VideoClip[] = storedLegacyVideo
      ? [
          {
            url: storedLegacyVideo,
            duration: clipDuration,
            label:
              directorPack.scenes[0]?.label ||
              (sceneCount > 1
                ? `Scene 1 (${clipDuration}s)`
                : `${clipDuration}s Video`),
          },
        ]
      : [];

    const summary = storedLegacyVideo
      ? `AI Video (${totalDuration}s · ${aspectRatio}) ready: ${directorPack.title}`
      : `Could not finish video GPU render right now — tap Regenerate Video to retry`;

    const newHistory: Message[] = [
      ...history,
      {
        role: "user",
        content: `[Video · ${totalDuration}s] ${prompt}`,
        ...(storedUserImage ? { image: storedUserImage } : {}),
      },
      {
        role: "assistant",
        content: summary,
        ...(storedLegacyVideo ? { video: storedLegacyVideo, clips: initialClips } : {}),
        ...(audioUrl ? { audio: audioUrl } : {}),
        videoPack: directorPack,
      },
    ];

    let savedChatId = chatId;
    if (savedChatId) {
      const { error } = await supabase
        .from("conversations")
        .update({
          messages: newHistory,
          updated_at: new Date().toISOString(),
        })
        .eq("id", savedChatId)
        .eq("user_id", authData.user.id);

      if (error) {
        console.error(error);
        return errorResponse("Could not save generated video.", 500);
      }
    } else {
      const { data, error } = await supabase
        .from("conversations")
        .insert({
          user_id: authData.user.id,
          title: `🎬 ${directorPack.title.slice(0, 65)}`,
          messages: newHistory,
        })
        .select("id")
        .single();

      if (error || !data) {
        console.error(error);
        return errorResponse("Could not create conversation.", 500);
      }

      savedChatId = data.id;
    }

    return NextResponse.json({
      success: true,
      chatId: savedChatId,
      video: generated?.video || null,
      audioUrl,
      clips: initialClips,
      totalDuration,
      sceneCount,
      videoPack: directorPack,
      summary,
      provider: generated?.provider || "director-only",
      ...(tokenCharge && tokenCharge.ok
        ? {
            tokensRemaining: tokenCharge.tokensRemaining,
            tokensSpent: tokenCharge.tokensSpent,
            isInfinite: tokenCharge.isInfinite,
          }
        : {}),
    });
  } catch (error) {
    if (error instanceof RequestValidationError) {
      return errorResponse(error.message, error.status);
    }
    console.error("ASTRION video generation error:", error);
    return errorResponse(
      "AI video generation is temporarily unavailable. Please try again.",
      500
    );
  }
}
