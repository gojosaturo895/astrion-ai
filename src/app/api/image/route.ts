import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
};

type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";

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

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function generateWithHuggingFace(
  prompt: string,
  aspectRatio: AspectRatio,
  hfToken: string
) {
  const primaryHfModel =
    process.env.HF_IMAGE_MODEL || "black-forest-labs/FLUX.1-schnell";
  const models =
    primaryHfModel === "black-forest-labs/FLUX.1-schnell"
      ? [primaryHfModel, "stabilityai/stable-diffusion-xl-base-1.0"]
      : [primaryHfModel, "black-forest-labs/FLUX.1-schnell"];

  const dims = ASPECT_DIMENSIONS[aspectRatio];
  let lastStatus = 500;
  let lastError = "Image generation failed.";

  for (const model of models) {
    const response = await fetch(
      `https://router.huggingface.co/hf-inference/models/${model}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${hfToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          inputs: prompt,
          parameters: {
            width: dims.width,
            height: dims.height,
          },
        }),
      }
    );

    if (response.ok) {
      const contentType = response.headers.get("content-type") || "image/jpeg";
      const arrayBuffer = await response.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString("base64");
      return {
        image: `data:${contentType};base64,${base64}`,
        caption: `Generated image for: ${prompt}`,
        provider: `huggingface:${model}`,
      };
    }

    lastStatus = response.status;
    const text = await response.text().catch(() => "");
    lastError = text || `Hugging Face returned HTTP ${response.status}`;
    console.warn(`HF model ${model} failed (${response.status}):`, lastError);
  }

  throw Object.assign(new Error(lastError), { status: lastStatus });
}

async function generateWithGemini(
  prompt: string,
  aspectRatio: AspectRatio,
  apiKey: string
) {
  const ai = new GoogleGenAI({ apiKey });
  const primaryGeminiImage =
    process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
  const models =
    primaryGeminiImage === "gemini-3.1-flash-image"
      ? [primaryGeminiImage, "gemini-2.5-flash-image"]
      : [primaryGeminiImage, "gemini-3.1-flash-image"];

  let lastError: unknown = null;

  for (const model of models) {
    try {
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
    } catch (error) {
      lastError = error;
      console.warn(`Gemini image model ${model} failed:`, error);
    }
  }

  throw lastError ?? new Error("Gemini image generation failed.");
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
    const prompt = String(body.prompt || "").trim();
    const chatId = body.chatId ? String(body.chatId) : null;
    const rawRatio = String(body.aspectRatio || "1:1");
    const aspectRatio: AspectRatio =
      rawRatio in ASPECT_DIMENSIONS ? (rawRatio as AspectRatio) : "1:1";

    if (!prompt || prompt.length > 2000) {
      return errorResponse("Image prompt must be 1–2000 characters.", 400);
    }

    if (chatId && !/^[0-9a-f-]{36}$/i.test(chatId)) {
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
    const preferGemini = process.env.IMAGE_PROVIDER === "gemini";

    if (!hfToken && !geminiKey) {
      return errorResponse(
        "Image generation is not configured (missing HF_TOKEN or GEMINI_API_KEY).",
        500
      );
    }

    let generated: { image: string; caption: string; provider: string };

    if (hfToken && !preferGemini) {
      try {
        generated = await generateWithHuggingFace(prompt, aspectRatio, hfToken);
      } catch (hfErr) {
        if (geminiKey) {
          generated = await generateWithGemini(prompt, aspectRatio, geminiKey);
        } else {
          throw hfErr;
        }
      }
    } else if (geminiKey) {
      try {
        generated = await generateWithGemini(prompt, aspectRatio, geminiKey);
      } catch (gemErr) {
        if (hfToken) {
          generated = await generateWithHuggingFace(
            prompt,
            aspectRatio,
            hfToken
          );
        } else {
          throw gemErr;
        }
      }
    } else {
      generated = await generateWithHuggingFace(prompt, aspectRatio, hfToken);
    }

    const newHistory: Message[] = [
      ...history,
      { role: "user", content: `[Image] ${prompt}` },
      { role: "assistant", content: generated.caption, image: generated.image },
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
          title: `🎨 ${prompt.slice(0, 65)}`,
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
      image: generated.image,
      caption: generated.caption,
      provider: generated.provider,
    });
  } catch (error: unknown) {
    console.error("ASTRION image generation error:", error);
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof (error as { status?: unknown }).status === "number"
        ? (error as { status: number }).status
        : 500;

    if (status === 429) {
      return errorResponse(
        "Image quota unavailable on the free Gemini tier. Add a free Hugging Face HF_TOKEN or enable Gemini billing in Vercel env vars.",
        429
      );
    }

    return errorResponse(
      "Image generation is temporarily unavailable. Please try again.",
      500
    );
  }
}
