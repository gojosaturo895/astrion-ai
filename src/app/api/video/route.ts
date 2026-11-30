import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI, Type } from "@google/genai";

export type VideoScene = {
  label: string;
  camera: string;
  prompt: string;
};

export type VideoDirectorPack = {
  title: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  hook: string;
  motionPrompt: string;
  scenes: VideoScene[];
  voiceover: string;
  caption: string;
};

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
  video?: string;
  videoPack?: VideoDirectorPack;
};

type VideoRatio = "16:9" | "9:16" | "1:1";

const LTX_DIMENSIONS: Record<VideoRatio, { height: number; width: number }> = {
  "16:9": { height: 512, width: 704 },
  "9:16": { height: 704, width: 512 },
  "1:1": { height: 512, width: 512 },
};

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

async function buildDirectorPack(
  rawPrompt: string,
  aspectRatio: VideoRatio,
  geminiKey: string,
  parsedImage: { mimeType: string; data: string } | null
): Promise<VideoDirectorPack> {
  const isGojo = /\bgojo\b/i.test(rawPrompt);
  const isSheru = /\bsheru\b/i.test(rawPrompt);

  const defaultMotion = isGojo
    ? "Dynamic 2D anime action shot of Satoru Gojo with spiky silver hair and black round sunglasses lowered slightly revealing glowing neon blue eyes, swirling glowing purple Hollow Purple energy around his raised hand, dark shrine background, camera smooth orbit and dolly in, crisp cel animation"
    : isSheru
      ? "Pixar-style 3D animated confident cool tabby cat Sheru Bhai wearing black sunglasses and a gold chain riding a sporty neon motorbike through vibrant bustling Lahore night market lights, smooth tracking camera shot, comedic heroic energy, crisp lighting"
      : `Cinematic high-detail smooth motion video of ${rawPrompt}, dynamic camera tracking movement, dramatic studio lighting, crisp fluid animation`;

  const fallbackPack: VideoDirectorPack = {
    title: rawPrompt.slice(0, 60) || "AI Video",
    aspectRatio,
    hook: `0–3s Hook: Instant dramatic close-to-medium reveal with motion impact and booming bass drop (${aspectRatio}).`,
    motionPrompt: defaultMotion,
    scenes: [
      {
        label: "Scene 1 (0–5s Hook)",
        camera: "Fast dolly-in + dramatic rim light",
        prompt: `${defaultMotion}, opening hook action beat, ${aspectRatio} aspect ratio, ultra-sharp, zero text overlay`,
      },
      {
        label: "Scene 2 (5–10s Climax)",
        camera: "Dynamic orbit tracking shot",
        prompt: `Continuation of the same character and setting: intensity peaks with dramatic movement, glowing particle effects, volumetric lighting, ${aspectRatio} aspect ratio`,
      },
      {
        label: "Scene 3 (10–15s Finale)",
        camera: "Heroic low-angle slow-motion push",
        prompt: `Epic finale pose of the same character looking straight at camera with wind & sparks in background, clean studio grade, ${aspectRatio} aspect ratio`,
      },
    ],
    voiceover: isSheru
      ? "VO (Desi swag tone): \"Scene dekho bhai... entry aisi honi chahiye ke sab dekhte reh jayen!\" [SFX: Bass drop + engine rev]"
      : "VO: Punchy 1-line hook synced with beat drop. [SFX: Whoosh + cinematic boom]",
    caption: `${rawPrompt.slice(0, 80)} #ASTRIONAI #AIVideo #GoogleFlow #Veo`,
  };

  if (!geminiKey) {
    return fallbackPack;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const modelsToTry =
      primaryModel === "gemini-3.5-flash-lite"
        ? [primaryModel, "gemini-3.1-flash-lite"]
        : [primaryModel, "gemini-3.5-flash-lite"];

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    if (parsedImage) {
      parts.push({ inlineData: parsedImage });
    }
    parts.push({
      text: `Create a viral AI Video Director Pack for request: "${rawPrompt}". Target aspect ratio: ${aspectRatio}.${
        parsedImage
          ? " An input reference image is attached — describe the exact subject, outfit, colors, and style from that image inside motionPrompt and every scene prompt so the generated video faithfully animates it."
          : ""
      }`,
    });

    for (const model of modelsToTry) {
      try {
        const result = await Promise.race([
          ai.models.generateContent({
            model,
            contents: [{ role: "user", parts }],
            config: {
              systemInstruction:
                "You are ASTRION AI Video Director (expert in LTX-Video, Veo, Google Flow, and viral YouTube Shorts / Reels like Sheru Bhai or anime edits). Return strict JSON matching the schema:\n- title: Short catchy title.\n- hook: 1 concise sentence explaining the 0-3s visual hook.\n- motionPrompt: One clean English text-to-video prompt under 55 words describing continuous camera motion, subject action, lighting, and visual style (for anime use 2D MAPPA cel animation; for Sheru Bhai style use Pixar 3D comedic cool anthropomorphic tabby cat Sheru Bhai with sunglasses & gold chain). Never include quotes or on-screen text instructions.\n- scenes: Exactly 3 sequential Google Flow / Veo ready scene prompts maintaining the SAME character, outfit, and style across all 3 shots.\n- voiceover: Punchy dialogue/VO + [SFX] cues matching user language (Roman Urdu, Hindi, or English).\n- caption: Viral social caption with 4-6 relevant hashtags.",
              temperature: 0.65,
              maxOutputTokens: 1200,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  hook: { type: Type.STRING },
                  motionPrompt: { type: Type.STRING },
                  scenes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        camera: { type: Type.STRING },
                        prompt: { type: Type.STRING },
                      },
                      required: ["label", "camera", "prompt"],
                    },
                  },
                  voiceover: { type: Type.STRING },
                  caption: { type: Type.STRING },
                },
                required: [
                  "title",
                  "hook",
                  "motionPrompt",
                  "scenes",
                  "voiceover",
                  "caption",
                ],
              },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Director timeout")), 9000)
          ),
        ]);

        const rawJson = result.text?.trim();
        if (!rawJson) continue;
        const parsed = JSON.parse(rawJson) as Partial<VideoDirectorPack>;
        return {
          title: String(parsed.title || fallbackPack.title).trim(),
          aspectRatio,
          hook: String(parsed.hook || fallbackPack.hook).trim(),
          motionPrompt: String(
            parsed.motionPrompt || fallbackPack.motionPrompt
          ).trim(),
          scenes:
            Array.isArray(parsed.scenes) && parsed.scenes.length > 0
              ? parsed.scenes.slice(0, 4).map((s, idx) => ({
                  label: String(s.label || `Scene ${idx + 1}`).trim(),
                  camera: String(s.camera || "Cinematic motion").trim(),
                  prompt: String(s.prompt || fallbackPack.motionPrompt).trim(),
                }))
              : fallbackPack.scenes,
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

  return fallbackPack;
}

async function fetchVideoAsResult(
  videoUrl: string,
  provider: string,
  headers?: Record<string, string>
): Promise<{ video: string; provider: string }> {
  const res = await fetch(videoUrl, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Could not download generated video (${res.status}).`);
  }

  const contentType = res.headers.get("content-type") || "video/mp4";
  if (!contentType.startsWith("video/") && !contentType.includes("octet-stream")) {
    throw new Error(`Unexpected video content-type: ${contentType}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  // Store smaller clips (< 2.5 MB) directly as data URLs so they persist permanently in Supabase.
  if (buffer.length > 0 && buffer.length <= 2_500_000) {
    const mime = contentType.startsWith("video/") ? contentType : "video/mp4";
    return {
      video: `data:${mime};base64,${buffer.toString("base64")}`,
      provider,
    };
  }

  return { video: videoUrl, provider };
}

async function generateWithLtxSpace(
  prompt: string,
  aspectRatio: VideoRatio,
  hfToken?: string
): Promise<{ video: string; provider: string }> {
  const spaceBase = "https://lightricks-ltx-video-distilled.hf.space";
  const dims = LTX_DIMENSIONS[aspectRatio];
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
        2,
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
      signal: AbortSignal.timeout(45_000),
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
  pollinationsKey: string
): Promise<{ video: string; provider: string }> {
  const seed = Math.floor(Math.random() * 1_000_000);
  const url = `https://gen.pollinations.ai/image/${encodeURIComponent(
    prompt
  )}?model=wan-fast&aspectRatio=${encodeURIComponent(
    aspectRatio
  )}&nologo=true&seed=${seed}`;

  return fetchVideoAsResult(url, "pollinations:wan-fast", {
    Authorization: `Bearer ${pollinationsKey}`,
  });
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

    const body = await request.json();
    const rawPrompt = String(body.prompt || "").trim();
    const chatId = body.chatId ? String(body.chatId) : null;
    const imageData = typeof body.imageData === "string" ? body.imageData : "";
    const requestedRatio: VideoRatio =
      body.aspectRatio === "9:16" ||
      body.aspectRatio === "1:1" ||
      body.aspectRatio === "16:9"
        ? body.aspectRatio
        : "16:9";
    const aspectRatio = detectVideoRatio(rawPrompt, requestedRatio);

    if ((!rawPrompt && !imageData) || rawPrompt.length > 2000) {
      return errorResponse("Video prompt must be 1–2000 characters.", 400);
    }

    if (imageData && imageData.length > 5_500_000) {
      return errorResponse("Attached image is too large (max ~4 MB).", 400);
    }

    const parsedImage = imageData ? parseDataUrl(imageData) : null;
    if (imageData && !parsedImage) {
      return errorResponse("Unsupported image format.", 400);
    }

    if (chatId && !/^[0-9a-f-]{36}$/i.test(chatId)) {
      return errorResponse("Invalid conversation ID.", 400);
    }

    const prompt = rawPrompt || "Animate this image with cinematic motion";

    const supabase = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }

    const quotaPromise = supabase.rpc("consume_ai_request");
    const conversationPromise = chatId
      ? supabase
          .from("conversations")
          .select("id, messages")
          .eq("id", chatId)
          .eq("user_id", authData.user.id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null });

    const [
      { data: allowed, error: quotaError },
      { data: conversation, error: conversationError },
    ] = await Promise.all([quotaPromise, conversationPromise]);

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

    const geminiKey = process.env.GEMINI_API_KEY || "";
    const hfToken =
      process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || "";
    const pollinationsKey = process.env.POLLINATIONS_API_KEY || "";

    const directorPack = await buildDirectorPack(
      prompt,
      aspectRatio,
      geminiKey,
      parsedImage
    );

    let generated: { video: string; provider: string } | null = null;

    if (pollinationsKey) {
      try {
        generated = await generateWithPollinationsVideo(
          directorPack.motionPrompt,
          aspectRatio,
          pollinationsKey
        );
      } catch (err) {
        console.warn("Pollinations video fallback triggered:", err);
      }
    }

    // Try LTX-Video anonymous first (avoids shared HF token ZeroGPU cooldown), then authenticated.
    if (!generated) {
      try {
        generated = await generateWithLtxSpace(
          directorPack.motionPrompt,
          aspectRatio
        );
      } catch (err) {
        console.warn("LTX-Video anonymous failed, trying HF token:", err);
        if (hfToken) {
          try {
            generated = await generateWithLtxSpace(
              directorPack.motionPrompt,
              aspectRatio,
              hfToken
            );
          } catch (authErr) {
            console.warn("LTX-Video HF token fallback failed:", authErr);
          }
        }
      }
    }

    const summary = generated
      ? `AI Video (${aspectRatio}) ready: ${directorPack.title}`
      : `AI Video Director Pack ready for "${directorPack.title}" (GPU video server busy — tap Regenerate Video or copy Google Flow / Veo scenes below)`;

    const newHistory: Message[] = [
      ...history,
      {
        role: "user",
        content: `[Video] ${prompt}`,
        ...(imageData ? { image: imageData } : {}),
      },
      {
        role: "assistant",
        content: summary,
        ...(generated ? { video: generated.video } : {}),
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
      videoPack: directorPack,
      summary,
      provider: generated?.provider || "director-only",
    });
  } catch (error) {
    console.error("ASTRION video generation error:", error);
    return errorResponse(
      "AI video generation is temporarily unavailable. Please try again.",
      500
    );
  }
}
