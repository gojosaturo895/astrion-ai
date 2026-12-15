import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";
import { buildCharacterContextBlock } from "@/lib/character-lore";
import { persistDataUrlToStorage } from "@/lib/media-storage";
import {
  generateFlowchartImageDataUrl,
  isFlowchartOrMindmapPrompt,
} from "@/lib/flowchart-svg";
import {
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  RequestValidationError,
  safeFetchRemoteBytes,
} from "@/lib/security";

const ALLOWED_REMOTE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export const maxDuration = 90;

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
};

type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";

type ResolvedImage = {
  buffer: Buffer;
  base64: string;
  mimeType: string;
  dataUrl: string;
  publicUrl: string | null;
};

const ASPECT_DIMENSIONS: Record<
  AspectRatio,
  { width: number; height: number }
> = {
  "1:1": { width: 1024, height: 1024 },
  "16:9": { width: 1024, height: 576 },
  "9:16": { width: 576, height: 1024 },
  "4:3": { width: 1024, height: 768 },
  "3:4": { width: 768, height: 1024 },
};

const ZIMAGE_RESOLUTIONS: Record<AspectRatio, string> = {
  "1:1": "1024x1024 ( 1:1 )",
  "16:9": "1280x720 ( 16:9 )",
  "9:16": "720x1280 ( 9:16 )",
  "4:3": "1152x864 ( 4:3 )",
  "3:4": "864x1152 ( 3:4 )",
};

function detectAspectRatio(prompt: string, fallback: AspectRatio): AspectRatio {
  if (/\b9\s*:\s*16\b|\b(shorts?|reels?|tiktok|vertical|phone\s+wallpaper)\b/i.test(prompt)) {
    return "9:16";
  }
  if (/\b16\s*:\s*9\b|\b(thumbnail|youtube|widescreen|desktop\s+wallpaper|banner|landscape)\b/i.test(prompt)) {
    return "16:9";
  }
  if (/\b4\s*:\s*3\b/i.test(prompt)) return "4:3";
  if (/\b3\s*:\s*4\b|\bportrait\b/i.test(prompt)) return "3:4";
  return fallback;
}

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function callTextEnhancer(
  systemInstruction: string,
  userBody: string,
  geminiKey: string,
  pollinationsKey: string,
  options?: { temperature?: number; maxOutputTokens?: number; timeoutMs?: number }
): Promise<string | null> {
  const temperature = options?.temperature ?? 0.35;
  const maxOutputTokens = options?.maxOutputTokens ?? 220;
  const timeoutMs = options?.timeoutMs ?? 4500;

  if (geminiKey) {
    try {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const modelsToTry =
        primaryModel === "gemini-3.5-flash-lite"
          ? [primaryModel, "gemini-3.1-flash-lite"]
          : [primaryModel, "gemini-3.5-flash-lite"];

      for (const model of modelsToTry) {
        try {
          const result = await Promise.race([
            ai.models.generateContent({
              model,
              contents: userBody,
              config: {
                systemInstruction,
                temperature,
                maxOutputTokens,
              },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("Prompt enhancer timeout")), timeoutMs)
            ),
          ]);
          const enhanced = result.text?.trim().replace(/^["']|["']$/g, "");
          if (enhanced) return enhanced;
        } catch (err) {
          console.warn(`Prompt enhancer Gemini ${model} failed:`, err);
        }
      }
    } catch (err) {
      console.warn("Prompt enhancer Gemini init fallback:", err);
    }
  }

  // Pollinations OpenAI-compatible text fallback (translates Roman Urdu/Hindi reliably when Gemini is busy)
  const pollEndpoints: Array<{ url: string; headers: Record<string, string> }> = [];
  if (pollinationsKey) {
    pollEndpoints.push({
      url: "https://gen.pollinations.ai/v1/chat/completions",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pollinationsKey}`,
      },
    });
  }
  pollEndpoints.push({
    url: "https://text.pollinations.ai/openai",
    headers: { "Content-Type": "application/json" },
  });

  for (const endpoint of pollEndpoints) {
    try {
      const res = await fetch(endpoint.url, {
        method: "POST",
        headers: endpoint.headers,
        body: JSON.stringify({
          model: "openai",
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: userBody },
          ],
          temperature,
          max_tokens: maxOutputTokens,
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const enhanced = data?.choices?.[0]?.message?.content
        ?.trim()
        .replace(/^["']|["']$/g, "");
      if (enhanced && !enhanced.startsWith("<") && enhanced.length >= 6) {
        return enhanced;
      }
    } catch (err) {
      console.warn(`Prompt enhancer Pollinations (${endpoint.url}) failed:`, err);
    }
  }

  return null;
}

async function enhanceImagePrompt(
  rawPrompt: string,
  geminiKey: string,
  pollinationsKey = ""
) {
  const cleaned =
    rawPrompt
      .replace(
        /^(?:(?:please|plz|pls)\s+)?(?:(?:mujhe|mujh|mujhko|mere\s+liye|hamain|hamein|humein|yar|yaar|bro)\s+)?(?:(?:ek|aik|a|an|the)\s+)?(?:make|create|generate|draw|paint|sketch|design|show|render|bna\s+ka\s+do|bana\s+ka\s+do|bana\s+kar\s+do|bna\s+kar\s+do|bna\s+do|bana\s+do|bnado|banado|bnao|banao|bna|dikha\s+do|dikhao|chahiye|chaiya|chiya)?\s*(?:me\s+)?(?:a|an|the|ek|aik)?\s*/i,
        ""
      )
      .replace(
        /^(?:image|picture|pic|photo|wallpaper|artwork|drawing|illustration|tasveer|tasweer|fotu)\s+(?:of\s+|ki\s+|ka\s+|ke\s+)?/i,
        ""
      )
      .replace(
        /\s+(?:ki|ka|ke)\s+(?:(?:ek|aik|hd|4k|real|realistic)\s+)*(?:image|picture|pic|photo|wallpaper|artwork|drawing|illustration|tasveer|tasweer|fotu)(?:\s+(?:bna|bana|bnao|banao|bnado|banado|bna\s+do|bana\s+do|bna\s+ka\s+do|bana\s+ka\s+do|bana\s+kar\s+do|bna\s+kar\s+do|dikhao|dikha\s+do|chahiye|chaiya|chiya|please|plz|pls))*\s*$/i,
        ""
      )
      .replace(
        /\s+(?:(?:image|picture|pic|photo|wallpaper|tasveer|tasweer|fotu)\s+)?(?:bna\s+ka\s+do|bana\s+ka\s+do|bana\s+kar\s+do|bna\s+kar\s+do|bna\s+do|bana\s+do|bnado|banado|bnao|banao|bna|dikha\s+do|dikhao|chahiye|chaiya|chiya|please|plz|pls)+\s*$/i,
        ""
      )
      .trim() || rawPrompt;

  const { matched, styleHint, specText } = buildCharacterContextBlock(rawPrompt);

  const isDiagram = /\b(flow\s*chart|flowchart|diagram|mind\s*map|mindmap|infographic|chart|schematic|anatomy|cycle|hierarchy|blueprint|architecture)\b/i.test(
    rawPrompt
  );
  const isPersonSubject =
    matched.length > 0 ||
    /\b(person|man|woman|boy|girl|portrait|selfie|king|queen|warrior|hero|knight|doctor|teacher|student|actor|singer|bride|groom|face|character)\b/i.test(
      rawPrompt
    );
  const wantsFullBody = /\b(full|full\s*body|head\s*to\s*toe|standing)\b/i.test(
    rawPrompt
  );
  const framingHint = isDiagram
    ? "Flat 2D educational diagram layout framed cleanly edge-to-edge with crisp white margin and zero people"
    : isPersonSubject
      ? wantsFullBody
        ? "Full-body head-to-toe wide shot cleanly framed with generous space above head and below feet"
        : "Waist-up medium shot cleanly framed with full head, crown/hair, shoulders, hands, and upper body visible with headroom"
      : "Clean well-balanced composition centered neatly with generous margin and crisp subject clarity";

  const deterministicFallback =
    matched.length > 0
      ? `${framingHint} of ${matched.map((m) => m.visualSpec).join(" alongside ")}, scene: ${cleaned}, ${styleHint}`
      : `${framingHint} of ${cleaned}, ${styleHint}`;

  const promptBody = [
    `User request: "${rawPrompt}"`,
    `Cleaned core subject: "${cleaned}"`,
    `Framing requirement: ${framingHint}`,
    `Required visual medium/style: ${styleHint}`,
    specText
      ? `STRICT CHARACTER / DEITY VISUAL SPECS (preserve each character's unique identity cleanly with ZERO trait mixing):\n${specText}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const enhanced = await callTextEnhancer(
    "Turn the user's request (which may be in English, Roman Urdu, Hindi, or mixed Urdu-English) into one vivid, ultra-crisp English text-to-image prompt (max 105 words). CRITICAL RULES:\n1. Translate any Roman Urdu/Hindi words accurately into rich English scenery/subject details (e.g., 'mujh umerkot ki image bna ka do' -> scenic photograph of historic Umerkot city and Umerkot Fort in Sindh, Pakistan).\n2. NEVER confuse characters! Distinguish each requested character or Hindu deity strictly by their authentic face, hair, eyes, markings, attire, weapon/props, and art style (for example: Gojo vs Sukuna vs Kakashi vs Killua vs Toshiro vs Kaneki vs Goku vs Naruto; Lord Krishna vs Lord Shiva vs Hanuman vs Rama vs Ganesha). Keep traits completely distinct when multiple characters appear together.\n3. Respect sacred Hindu Gods/Lords (Krishna, Shiva, Hanuman, Rama, Ganesha, Durga, Kali, Saraswati, Lakshmi) using authentic traditional Indian devotional iconography & majestic serene style (never turn Hindu deities into anime characters unless the user explicitly asks for anime).\n4. Respect anime subjects with authentic 2D Japanese studio anime illustration style (never 3D CGI unless asked).\n5. Follow the requested framing strictly: include full head/hair/crown ONLY when people/characters are requested; for cities, landmarks, nature, objects, or diagrams, focus cleanly on the subject with zero random people or faces.\n6. Output ONLY the enhanced prompt text, no quotes or markdown.",
    promptBody,
    geminiKey,
    pollinationsKey,
    { temperature: 0.35, maxOutputTokens: 220, timeoutMs: 4500 }
  );

  if (enhanced) {
    if (
      matched.some((m) => m.id === "gojo") &&
      !/\b(blindfold|mask)\b/i.test(rawPrompt) &&
      /\b(wearing|wears|with)\s+(a\s+)?(black\s+)?(cloth\s+)?(blindfold|mask)\b/i.test(
        enhanced
      )
    ) {
      return deterministicFallback;
    }
    return enhanced;
  }

  return deterministicFallback;
}

async function generateWithZImageTurbo(
  prompt: string,
  aspectRatio: AspectRatio,
  hfToken?: string
) {
  const spaceBase = "https://tongyi-mai-z-image-turbo.hf.space";
  const attempt = async (token?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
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
      throw Object.assign(
        new Error(`Z-Image-Turbo init returned HTTP ${startRes.status}`),
        { status: startRes.status }
      );
    }

    const startData = (await startRes.json()) as { event_id?: string };
    if (!startData.event_id) {
      throw new Error("Z-Image-Turbo did not return an event_id.");
    }

    const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
    const resultRes = await fetch(
      `${spaceBase}/gradio_api/call/generate/${startData.event_id}`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(38_000),
      }
    );

    if (!resultRes.ok) {
      throw new Error(`Z-Image-Turbo result returned HTTP ${resultRes.status}`);
    }

    const sseText = await resultRes.text();
    if (sseText.includes("event: error")) {
      throw new Error("Z-Image-Turbo returned an inference error.");
    }

    const urlMatch = sseText.match(/"url":\s*"([^"]+)"/);
    const fileUrl = urlMatch?.[1];
    if (!fileUrl) {
      throw new Error("Z-Image-Turbo did not return an image URL.");
    }

    const { buffer: imgBuffer, contentType: fetchedType } =
      await safeFetchRemoteBytes(fileUrl, {
        maxBytes: 15 * 1024 * 1024,
        timeoutMs: 20_000,
        allowedHostSuffixes: [".hf.space", ".huggingface.co"],
        authHostSuffixes: [".hf.space", ".huggingface.co"],
        headers: authHeaders,
      });

    const mimeType = fetchedType.startsWith("image/") ? fetchedType : "image/png";
    const base64 = imgBuffer.toString("base64");
    return {
      image: `data:${mimeType};base64,${base64}`,
      caption: `Generated image for: ${prompt}`,
      provider: token ? "hf-space:z-image-turbo-auth" : "hf-space:z-image-turbo",
    };
  };

  try {
    return await attempt(undefined);
  } catch (anonErr) {
    if (hfToken) {
      return await attempt(hfToken);
    }
    throw anonErr;
  }
}

async function generateWithFluxSchnellSpace(
  prompt: string,
  aspectRatio: AspectRatio,
  hfToken?: string
) {
  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const spaces = [
    "https://black-forest-labs-flux-1-schnell.hf.space",
    "https://evalstate-flux1-schnell.hf.space",
  ];
  const seed = Math.floor(Math.random() * 1_000_000);

  for (const spaceBase of spaces) {
    for (const token of [undefined, hfToken || undefined]) {
      if (token === undefined && spaces.length === 0) continue;
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token) headers.Authorization = `Bearer ${token}`;

        const startRes = await fetch(`${spaceBase}/gradio_api/call/infer`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            data: [prompt, seed, true, dims.width, dims.height, 4],
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!startRes.ok) continue;

        const { event_id } = (await startRes.json()) as { event_id?: string };
        if (!event_id) continue;

        const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
        const resultRes = await fetch(`${spaceBase}/gradio_api/call/infer/${event_id}`, {
          headers: authHeaders,
          signal: AbortSignal.timeout(35_000),
        });
        if (!resultRes.ok) continue;

        const sseText = await resultRes.text();
        if (sseText.includes("event: error")) continue;

        const fileUrl = sseText.match(/"url":\s*"([^"]+)"/)?.[1];
        if (!fileUrl) continue;

        const { buffer: imgBuffer, contentType: fetchedType } =
          await safeFetchRemoteBytes(fileUrl, {
            maxBytes: 15 * 1024 * 1024,
            timeoutMs: 20_000,
            allowedHostSuffixes: [".hf.space", ".huggingface.co"],
            authHostSuffixes: [".hf.space", ".huggingface.co"],
            headers: authHeaders,
          });

        const mimeType = fetchedType.startsWith("image/") ? fetchedType : "image/webp";
        const base64 = imgBuffer.toString("base64");
        return {
          image: `data:${mimeType};base64,${base64}`,
          caption: `Generated image for: ${prompt}`,
          provider: `hf-space:${spaceBase.includes("evalstate") ? "evalstate-flux1" : "bfl-flux1"}`,
        };
      } catch (err) {
        console.warn(`FLUX Space ${spaceBase} failed:`, err);
      }
      if (!hfToken) break;
    }
  }
  throw new Error("All FLUX.1-schnell spaces failed.");
}

async function generateWithHuggingFace(
  prompt: string,
  aspectRatio: AspectRatio,
  hfToken: string
) {
  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const response = await fetch(
    "https://router.huggingface.co/fal-ai/fal-ai/flux/schnell",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${hfToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt,
        image_size: { width: dims.width, height: dims.height },
      }),
    }
  );

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw Object.assign(
      new Error(text || `Hugging Face returned HTTP ${response.status}`),
      { status: response.status }
    );
  }

  const contentType = response.headers.get("content-type") || "image/jpeg";
  if (contentType.includes("application/json")) {
    const data = (await response.json()) as {
      images?: Array<{ url?: string }>;
    };
    const imageUrl = data.images?.[0]?.url;
    if (!imageUrl) throw new Error("Hugging Face returned no image URL.");
    const { buffer: imgBuffer, contentType: fetchedType } =
      await safeFetchRemoteBytes(imageUrl, {
        maxBytes: 15 * 1024 * 1024,
        timeoutMs: 20_000,
        allowedHostSuffixes: [".huggingface.co", ".hf.space"],
        authHostSuffixes: [".huggingface.co", ".hf.space"],
      });
    const imgType = fetchedType.startsWith("image/") ? fetchedType : "image/jpeg";
    const base64 = imgBuffer.toString("base64");
    return {
      image: `data:${imgType};base64,${base64}`,
      caption: `Generated image for: ${prompt}`,
      provider: "huggingface:flux-schnell",
    };
  }

  const base64 = Buffer.from(await response.arrayBuffer()).toString("base64");
  return {
    image: `data:${contentType};base64,${base64}`,
    caption: `Generated image for: ${prompt}`,
    provider: "huggingface:flux-schnell",
  };
}

async function generateWithGemini(
  prompt: string,
  aspectRatio: AspectRatio,
  apiKey: string
) {
  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";

  const result = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseModalities: ["IMAGE", "TEXT"],
      imageConfig: { aspectRatio },
    },
  });

  const parts = result.candidates?.[0]?.content?.parts || [];
  const imagePart = parts.find((part) => part.inlineData?.data);
  const textPart = parts.find((part) => part.text?.trim());

  if (!imagePart?.inlineData?.data) {
    throw new Error("Gemini did not return an image.");
  }

  const mimeType = imagePart.inlineData.mimeType || "image/png";
  return {
    image: `data:${mimeType};base64,${imagePart.inlineData.data}`,
    caption: textPart?.text?.trim() || `Generated image for: ${prompt}`,
    provider: `gemini:${model}`,
  };
}

async function generateWithCloudflare(
  prompt: string,
  accountId: string,
  apiToken: string
) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, steps: 4 }),
      signal: AbortSignal.timeout(30_000),
    }
  );

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw Object.assign(
      new Error(text || `Cloudflare AI returned HTTP ${response.status}`),
      { status: response.status }
    );
  }

  const contentType = response.headers.get("content-type") || "image/png";
  if (contentType.includes("application/json")) {
    const json = (await response.json()) as {
      result?: { image?: string };
    };
    const b64 = json.result?.image;
    if (!b64) throw new Error("Cloudflare AI returned no image.");
    return {
      image: `data:image/jpeg;base64,${b64}`,
      caption: `Generated image for: ${prompt}`,
      provider: "cloudflare:flux-1-schnell",
    };
  }

  const base64 = Buffer.from(await response.arrayBuffer()).toString("base64");
  return {
    image: `data:${contentType};base64,${base64}`,
    caption: `Generated image for: ${prompt}`,
    provider: "cloudflare:flux-1-schnell",
  };
}

async function generateWithPollinations(
  prompt: string,
  aspectRatio: AspectRatio,
  pollinationsKey?: string
) {
  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const seed = Math.floor(Math.random() * 1_000_000);
  const targetUrl = pollinationsKey
    ? `https://gen.pollinations.ai/image/${encodeURIComponent(
        prompt
      )}?model=flux&width=${dims.width}&height=${dims.height}&nologo=true&seed=${seed}`
    : `https://image.pollinations.ai/prompt/${encodeURIComponent(
        prompt
      )}?width=${dims.width}&height=${dims.height}&nologo=true&seed=${seed}`;

  const headers: Record<string, string> = { Accept: "image/*" };
  if (pollinationsKey) {
    headers.Authorization = `Bearer ${pollinationsKey}`;
  }

  const response = await fetch(targetUrl, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw Object.assign(
      new Error(`Image provider returned HTTP ${response.status}`),
      { status: response.status }
    );
  }

  const contentType = response.headers.get("content-type") || "image/jpeg";
  if (!contentType.startsWith("image/")) {
    throw new Error("Image provider did not return an image.");
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  // Guard against low-resolution error placeholders / blurry corrupt blobs.
  if (buffer.length < 15_000) {
    throw new Error(`Image provider returned tiny/incomplete blob (${buffer.length} bytes).`);
  }

  return {
    image: `data:${contentType};base64,${buffer.toString("base64")}`,
    caption: `Generated image for: ${prompt}`,
    provider: pollinationsKey ? "pollinations:gen" : "pollinations:free",
  };
}

async function resolveImageInput(input: string): Promise<ResolvedImage> {
  const trimmed = input.trim();
  const dataMatch = trimmed.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i
  );
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    const base64 = dataMatch[2];
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      throw new RequestValidationError(
        "Image must be non-empty and under 10 MB.",
        400
      );
    }
    return {
      buffer,
      base64,
      mimeType,
      dataUrl: `data:${mimeType};base64,${base64}`,
      publicUrl: null,
    };
  }

  const { buffer, contentType, finalUrl } = await safeFetchRemoteBytes(trimmed, {
    maxBytes: 10 * 1024 * 1024,
    timeoutMs: 15_000,
  });

  if (!ALLOWED_REMOTE_IMAGE_MIMES.has(contentType)) {
    throw new RequestValidationError(
      "Source URL must be a PNG, JPEG, WebP, or GIF image.",
      400
    );
  }
  const normalizedMime =
    contentType === "image/jpg" ? "image/jpeg" : contentType;
  if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
    throw new RequestValidationError("Source image must be under 10 MB.", 400);
  }
  const base64 = buffer.toString("base64");
  return {
    buffer,
    base64,
    mimeType: normalizedMime,
    dataUrl: `data:${normalizedMime};base64,${base64}`,
    publicUrl: finalUrl,
  };
}

async function enhanceEditPrompt(
  rawPrompt: string,
  geminiKey: string,
  pollinationsKey = ""
) {
  const cleaned =
    rawPrompt
      .replace(/^(?:\[Edit\s*Image\]\s*)+/i, "")
      .replace(
        /^(?:(?:please|plz|pls)\s+)?(?:(?:mujhe|mujh|mujhko|mere\s+liye)\s+)?(?:edit|modify|change|update|fix|retouch|karo|kardo|kar\s+do|bnao|banao|bna\s+do|bana\s+do|bna\s+ka\s+do|bana\s+ka\s+do|bana\s+kar\s+do)\s+(this|the|my|ye|is)?\s*(image|photo|pic|picture|tasveer|tasweer|fotu)?\s*[:,-]?\s*/i,
        ""
      )
      .trim() || rawPrompt.trim();

  const { matched, specText } = buildCharacterContextBlock(rawPrompt);
  const fallback =
    matched.length > 0
      ? `${cleaned} (${matched.map((m) => m.name).join(", ")})`
      : cleaned;

  const promptBody = [
    `User image edit request: "${rawPrompt}"`,
    specText ? `Character visual reference (only if asked to add/change them):\n${specText}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const enhanced = await callTextEnhancer(
    "Rewrite the user's image-editing request (which may be in English, Hindi, or Roman Urdu) into one concise, crystal-clear English image-edit instruction (max 65 words). Preserve the original subject's face, pose, composition, and untouched details unless the user asks to change them. Output ONLY the edit instruction text without quotes or markdown.",
    promptBody,
    geminiKey,
    pollinationsKey,
    { temperature: 0.25, maxOutputTokens: 160, timeoutMs: 4500 }
  );

  return enhanced || fallback;
}

async function editWithGemini(
  editPrompt: string,
  source: ResolvedImage,
  mask: ResolvedImage | null,
  aspectRatio: AspectRatio | "auto",
  apiKey: string
) {
  const ai = new GoogleGenAI({ apiKey });
  const candidates = Array.from(
    new Set(
      [
        process.env.GEMINI_IMAGE_MODEL,
        "gemini-3.1-flash-image",
        "gemini-2.5-flash-image",
      ].filter((m): m is string => Boolean(m))
    )
  );

  const instruction = mask
    ? `Edit ONLY the highlighted/white masked region shown in the second mask image according to this instruction, keeping everything outside the mask unchanged and blending naturally: ${editPrompt}`
    : `Edit the provided image according to this instruction while preserving untouched details, identity, and natural lighting: ${editPrompt}`;

  const contents = [
    { inlineData: { mimeType: source.mimeType, data: source.base64 } },
    ...(mask
      ? [{ inlineData: { mimeType: mask.mimeType, data: mask.base64 } }]
      : []),
    instruction,
  ];

  for (const model of candidates) {
    try {
      const result = await ai.models.generateContent({
        model,
        contents,
        config: {
          responseModalities: ["IMAGE", "TEXT"],
          ...(aspectRatio !== "auto" ? { imageConfig: { aspectRatio } } : {}),
        },
      });

      const parts = result.candidates?.[0]?.content?.parts || [];
      const imagePart = parts.find((part) => part.inlineData?.data);
      const textPart = parts.find((part) => part.text?.trim());
      if (!imagePart?.inlineData?.data) {
        continue;
      }
      const mimeType = imagePart.inlineData.mimeType || "image/png";
      return {
        image: `data:${mimeType};base64,${imagePart.inlineData.data}`,
        caption: textPart?.text?.trim() || `Edited image for: ${editPrompt}`,
        provider: `gemini-edit:${model}`,
      };
    } catch (err) {
      console.warn(`Gemini edit ${model} failed:`, err);
    }
  }
  throw new Error("Gemini image edit models unavailable.");
}

async function editWithPollinations(
  editPrompt: string,
  publicSourceUrl: string,
  aspectRatio: AspectRatio | "auto",
  pollinationsKey: string
) {
  const dims =
    aspectRatio !== "auto"
      ? ASPECT_DIMENSIONS[aspectRatio]
      : { width: 1024, height: 1024 };
  const seed = Math.floor(Math.random() * 1_000_000);

  for (const model of ["kontext", "black-forest-labs/flux.1-kontext-pro"]) {
    const targetUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
      editPrompt
    )}?model=${model}&image=${encodeURIComponent(publicSourceUrl)}&width=${
      dims.width
    }&height=${dims.height}&nologo=true&seed=${seed}`;

    const response = await fetch(targetUrl, {
      headers: {
        Accept: "image/*",
        Authorization: `Bearer ${pollinationsKey}`,
      },
      signal: AbortSignal.timeout(35_000),
    });
    if (!response.ok) continue;

    const contentType = response.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) continue;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 15_000) continue;

    return {
      image: `data:${contentType};base64,${buffer.toString("base64")}`,
      caption: `Edited image for: ${editPrompt}`,
      provider: `pollinations-edit:${model}`,
    };
  }
  throw new Error("Pollinations image edit failed.");
}

type GradioEditSpace = {
  name: string;
  baseUrl: string;
  buildData: (
    fileObj: Record<string, unknown>,
    prompt: string,
    seed: number
  ) => unknown[];
};

const GRADIO_EDIT_SPACES: GradioEditSpace[] = [
  {
    name: "flux-1-kontext-dev",
    baseUrl: "https://black-forest-labs-flux-1-kontext-dev.hf.space",
    buildData: (fileObj, prompt, seed) => [
      fileObj,
      prompt,
      seed,
      true,
      2.5,
      24,
    ],
  },
  {
    name: "qwen-image-edit",
    baseUrl: "https://qwen-qwen-image-edit.hf.space",
    buildData: (fileObj, prompt, seed) => [
      fileObj,
      prompt,
      seed,
      true,
      4,
      28,
      true,
    ],
  },
  {
    name: "qwen-image-edit-2509",
    baseUrl: "https://qwen-qwen-image-edit-2509.hf.space",
    buildData: (fileObj, prompt, seed) => [
      [{ image: fileObj }],
      prompt,
      seed,
      true,
      4,
      28,
      1024,
      1024,
      true,
    ],
  },
];

async function runGradioImageEditSpace(
  space: GradioEditSpace,
  source: ResolvedImage,
  editPrompt: string,
  token?: string
) {
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
  const ext = source.mimeType.includes("png")
    ? "png"
    : source.mimeType.includes("webp")
      ? "webp"
      : "jpg";

  const form = new FormData();
  form.append(
    "files",
    new Blob([new Uint8Array(source.buffer)], { type: source.mimeType }),
    `source.${ext}`
  );

  const upRes = await fetch(`${space.baseUrl}/gradio_api/upload`, {
    method: "POST",
    headers: authHeaders,
    body: form,
    signal: AbortSignal.timeout(15_000),
  });
  if (!upRes.ok) {
    throw new Error(`${space.name} upload returned HTTP ${upRes.status}`);
  }
  const uploaded = (await upRes.json()) as string[];
  if (!uploaded?.[0]) {
    throw new Error(`${space.name} upload returned no path.`);
  }

  const fileObj = {
    path: uploaded[0],
    url: `${space.baseUrl}/gradio_api/file=${uploaded[0]}`,
    orig_name: `source.${ext}`,
    mime_type: source.mimeType,
    size: source.buffer.length,
    is_stream: false,
    meta: { _type: "gradio.FileData" },
  };

  const seed = Math.floor(Math.random() * 1_000_000);
  const startRes = await fetch(`${space.baseUrl}/gradio_api/call/infer`, {
    method: "POST",
    headers: {
      ...(authHeaders || {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      data: space.buildData(fileObj, editPrompt, seed),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!startRes.ok) {
    throw new Error(`${space.name} infer returned HTTP ${startRes.status}`);
  }

  const { event_id } = (await startRes.json()) as { event_id?: string };
  if (!event_id) {
    throw new Error(`${space.name} did not return event_id.`);
  }

  const sseRes = await fetch(
    `${space.baseUrl}/gradio_api/call/infer/${event_id}`,
    {
      headers: authHeaders,
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!sseRes.ok) {
    throw new Error(`${space.name} SSE returned HTTP ${sseRes.status}`);
  }
  const sseText = await sseRes.text();
  if (sseText.includes("event: error")) {
    throw new Error(`${space.name} returned inference error.`);
  }

  const urlMatch = sseText.match(/"url":\s*"([^"]+)"/);
  const fileUrl = urlMatch?.[1];
  if (!fileUrl) {
    throw new Error(`${space.name} did not return output image URL.`);
  }

  const { buffer: imgBuffer, contentType: fetchedType } =
    await safeFetchRemoteBytes(fileUrl, {
      maxBytes: 15 * 1024 * 1024,
      timeoutMs: 20_000,
      allowedHostSuffixes: [".hf.space", ".huggingface.co"],
      authHostSuffixes: [".hf.space", ".huggingface.co"],
      headers: authHeaders,
    });
  const mimeType = fetchedType.startsWith("image/") ? fetchedType : "image/png";
  const base64 = imgBuffer.toString("base64");
  return {
    image: `data:${mimeType};base64,${base64}`,
    caption: `Edited image for: ${editPrompt}`,
    provider: `hf-space:${space.name}${token ? "-auth" : ""}`,
  };
}

async function editWithCloudflare(
  editPrompt: string,
  source: ResolvedImage,
  mask: ResolvedImage | null,
  accountId: string,
  apiToken: string
) {
  const model = mask
    ? "@cf/runwayml/stable-diffusion-v1-5-inpainting"
    : "@cf/runwayml/stable-diffusion-v1-5-img2img";
  const payload = mask
    ? {
        prompt: editPrompt,
        image: [...new Uint8Array(source.buffer)],
        mask: [...new Uint8Array(mask.buffer)],
        strength: 0.8,
        num_steps: 20,
      }
    : {
        prompt: editPrompt,
        image: [...new Uint8Array(source.buffer)],
        strength: 0.65,
        num_steps: 20,
      };

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(35_000),
    }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(text || `Cloudflare AI edit returned HTTP ${response.status}`);
  }
  const contentType = response.headers.get("content-type") || "image/png";
  const base64 = Buffer.from(await response.arrayBuffer()).toString("base64");
  return {
    image: `data:${contentType};base64,${base64}`,
    caption: `Edited image for: ${editPrompt}`,
    provider: mask ? "cloudflare:sd-inpainting" : "cloudflare:sd-img2img",
  };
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

    const body = await readJsonBodySafe(request, 12 * 1024 * 1024);
    const rawSourceImage =
      typeof body.sourceImage === "string" ? body.sourceImage.trim() : "";
    const rawMaskImage =
      typeof body.maskImage === "string" ? body.maskImage.trim() : "";
    const isEditMode = Boolean(rawSourceImage);

    const prompt = String(body.prompt || "")
      .replace(/^(?:\[(?:Image|Edit\s*Image)\]\s*)+/i, "")
      .trim();
    const chatId = body.chatId ? String(body.chatId) : null;
    const rawRatio = String(body.aspectRatio || (isEditMode ? "auto" : "1:1"));
    const requestedRatio: AspectRatio =
      rawRatio in ASPECT_DIMENSIONS ? (rawRatio as AspectRatio) : "1:1";
    const aspectRatio = detectAspectRatio(prompt, requestedRatio);
    const editAspectRatio: AspectRatio | "auto" =
      rawRatio === "auto" && !/\b(9\s*:\s*16|16\s*:\s*9|4\s*:\s*3|3\s*:\s*4|1\s*:\s*1)\b/i.test(prompt)
        ? "auto"
        : aspectRatio;

    if (!prompt || prompt.length > 2000) {
      return errorResponse("Image prompt must be 1–2000 characters.", 400);
    }

    if (chatId && !isValidUuid(chatId)) {
      return errorResponse("Invalid conversation ID.", 400);
    }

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
      console.error("Image rate limit RPC error:", quotaError);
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

    const hfToken =
      process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || "";
    const geminiKey = process.env.GEMINI_API_KEY || "";
    const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
    const cfToken = process.env.CLOUDFLARE_API_TOKEN || "";
    const pollinationsKey = process.env.POLLINATIONS_API_KEY || "";

    let generated: { image: string; caption: string; provider: string } | null =
      null;
    let storedSourceUrl: string | undefined;

    if (isEditMode) {
      let resolvedSource: ResolvedImage;
      let resolvedMask: ResolvedImage | null = null;
      try {
        resolvedSource = await resolveImageInput(rawSourceImage);
        if (rawMaskImage) {
          resolvedMask = await resolveImageInput(rawMaskImage);
        }
      } catch (imgErr) {
        return errorResponse(
          imgErr instanceof Error ? imgErr.message : "Invalid source image.",
          400
        );
      }

      storedSourceUrl = resolvedSource.publicUrl
        ? resolvedSource.publicUrl
        : await persistDataUrlToStorage(
            resolvedSource.dataUrl,
            authData.user.id,
            "images"
          );

      const editInstruction = await enhanceEditPrompt(
        prompt,
        geminiKey,
        pollinationsKey
      );

      if (geminiKey) {
        try {
          generated = await editWithGemini(
            editInstruction,
            resolvedSource,
            resolvedMask,
            editAspectRatio,
            geminiKey
          );
        } catch (gemEditErr) {
          console.warn("Gemini image edit fallback triggered:", gemEditErr);
        }
      }

      if (
        !generated &&
        pollinationsKey &&
        storedSourceUrl.startsWith("https://")
      ) {
        try {
          generated = await editWithPollinations(
            editInstruction,
            storedSourceUrl,
            editAspectRatio,
            pollinationsKey
          );
        } catch (polEditErr) {
          console.warn("Pollinations image edit fallback triggered:", polEditErr);
        }
      }

      if (!generated) {
        for (const space of GRADIO_EDIT_SPACES) {
          for (const spaceToken of [undefined, hfToken || undefined]) {
            try {
              generated = await runGradioImageEditSpace(
                space,
                resolvedSource,
                editInstruction,
                spaceToken
              );
              break;
            } catch (spaceErr) {
              console.warn(`Image edit space ${space.name} failed:`, spaceErr);
            }
            if (!hfToken) break;
          }
          if (generated) break;
        }
      }

      if (!generated && cfAccountId && cfToken) {
        try {
          generated = await editWithCloudflare(
            editInstruction,
            resolvedSource,
            resolvedMask,
            cfAccountId,
            cfToken
          );
        } catch (cfEditErr) {
          console.warn("Cloudflare image edit fallback triggered:", cfEditErr);
        }
      }

      if (!generated) {
        return errorResponse(
          "AI image edit servers are busy right now. Try again in a moment, or use Studio Edit to adjust, crop, draw, and save locally.",
          503
        );
      }
    } else if (isFlowchartOrMindmapPrompt(prompt)) {
      generated = await generateFlowchartImageDataUrl(
        prompt,
        geminiKey,
        pollinationsKey
      );
    } else {
      const visualPrompt = await enhanceImagePrompt(
        prompt,
        geminiKey,
        pollinationsKey
      );

      // Try configured providers in order, then fall back to free endpoints.
      if (pollinationsKey) {
        try {
          generated = await generateWithPollinations(
            visualPrompt,
            aspectRatio,
            pollinationsKey
          );
        } catch (polErr) {
          console.warn("Authenticated Pollinations fallback triggered:", polErr);
        }
      }

      if (!generated && cfAccountId && cfToken) {
        try {
          generated = await generateWithCloudflare(
            visualPrompt,
            cfAccountId,
            cfToken
          );
        } catch (cfErr) {
          console.warn("Cloudflare image fallback triggered:", cfErr);
        }
      }

      if (!generated) {
        try {
          generated = await generateWithZImageTurbo(
            visualPrompt,
            aspectRatio,
            hfToken
          );
        } catch (zErr) {
          console.warn("Z-Image-Turbo fallback triggered:", zErr);
        }
      }

      if (!generated) {
        try {
          generated = await generateWithFluxSchnellSpace(
            visualPrompt,
            aspectRatio,
            hfToken
          );
        } catch (fluxErr) {
          console.warn("FLUX.1-schnell HF Spaces fallback triggered:", fluxErr);
        }
      }

      if (!generated && hfToken) {
        try {
          generated = await generateWithHuggingFace(
            visualPrompt,
            aspectRatio,
            hfToken
          );
        } catch (hfErr) {
          console.warn("Hugging Face image fallback triggered:", hfErr);
        }
      }

      if (!generated && geminiKey) {
        try {
          generated = await generateWithGemini(
            visualPrompt,
            aspectRatio,
            geminiKey
          );
        } catch (gemErr) {
          console.warn("Gemini image fallback triggered:", gemErr);
        }
      }

      if (!generated) {
        try {
          generated = await generateWithPollinations(visualPrompt, aspectRatio);
        } catch (freeErr) {
          console.warn("All image providers unavailable:", freeErr);
          return errorResponse(
            "Image GPU servers are busy right now. Please tap Regenerate in a few seconds.",
            503
          );
        }
      }
    }

    const storedImageUrl = await persistDataUrlToStorage(
      generated.image,
      authData.user.id,
      "images"
    );
    const displayCaption = isEditMode
      ? `Edited image for: ${prompt}`
      : `Generated image for: ${prompt}`;

    const userHistoryEntry: Message = isEditMode
      ? {
          role: "user",
          content: `[Edit Image] ${prompt}`,
          ...(storedSourceUrl && !storedSourceUrl.startsWith("data:")
            ? { image: storedSourceUrl }
            : {}),
        }
      : { role: "user", content: `[Image] ${prompt}` };

    const newHistory: Message[] = [
      ...history,
      userHistoryEntry,
      { role: "assistant", content: displayCaption, image: storedImageUrl },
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
        return errorResponse("Could not save generated image.", 500);
      }
    } else {
      const { data, error } = await supabase
        .from("conversations")
        .insert({
          user_id: authData.user.id,
          title: `${isEditMode ? "🪄" : "🎨"} ${prompt.slice(0, 65)}`,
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
      image: storedImageUrl,
      sourceImage: storedSourceUrl,
      edited: isEditMode,
      caption: displayCaption,
      prompt,
      provider: generated.provider,
    });
  } catch (error: unknown) {
    if (error instanceof RequestValidationError) {
      return errorResponse(error.message, error.status);
    }
    console.error("ASTRION image generation error:", error);
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof (error as { status?: unknown }).status === "number"
        ? (error as { status: number }).status
        : 500;

    if (status === 402 || status === 429) {
      return errorResponse(
        "Free image quota reached on shared servers. Add a free POLLINATIONS_API_KEY (from enter.pollinations.ai) or Cloudflare Workers AI key in Vercel.",
        status
      );
    }

    return errorResponse(
      "Image generation is temporarily unavailable. Please try again.",
      500
    );
  }
}
