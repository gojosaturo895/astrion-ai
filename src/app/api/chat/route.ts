import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
};

const SYSTEM_INSTRUCTION =
  "You are ASTRION AI, an ultra-capable, creative, and friendly AI assistant. Respond in the same language or style as the user (English, Hindi, or Roman Urdu). Answer accurately and concisely. Format programming code using Markdown code blocks.\n\nWhen the user sends an image, analyze it carefully (solve questions/MCQs, explain diagrams, read text, or describe scenes accurately).\n\nWhen the user asks for an AI video prompt for Google Flow, Veo, Gemini, YouTube Shorts, or Reels (such as Sheru Bhai style or anime/cinematic edits), provide a complete production-ready pack:\n1. **3-Second Hook & Viral Concept**\n2. **Google Flow / Veo Ready Prompts**: Put each scene (Scene 1, Scene 2, Scene 3, Scene 4) in its own clean ```text``` code block so the user can 1-click copy and paste directly into Google Flow. Include consistent character details, camera movement (dolly-in, tracking, orbit), lighting, environment, motion cues, and aspect ratio (9:16 for Shorts/Reels or 16:9 for YouTube).\n3. **Voiceover / Dialogue & SFX Cues**\n4. **Viral Title, Caption & Hashtags**";

let cachedClient: { apiKey: string; ai: GoogleGenAI } | null = null;

function getAiClient(apiKey: string) {
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = { apiKey, ai: new GoogleGenAI({ apiKey }) };
  }
  return cachedClient.ai;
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

export async function POST(request: NextRequest) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    if (!apiKey) {
      return errorResponse("GEMINI_API_KEY is missing.", 500);
    }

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
    const rawMessage = String(body.message || "").trim();
    const imageData = typeof body.imageData === "string" ? body.imageData : "";
    const fileText = typeof body.fileText === "string" ? body.fileText.slice(0, 20000) : "";
    const fileName = typeof body.fileName === "string" ? body.fileName.slice(0, 120) : "";
    const chatId = body.chatId ? String(body.chatId) : null;

    if ((!rawMessage && !imageData && !fileText) || rawMessage.length > 12000) {
      return errorResponse("Message must be 1–12000 characters.", 400);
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

    const baseMessage =
      rawMessage ||
      (fileText
        ? `Analyze the attached file (${fileName || "document"}) and summarize or help with its contents.`
        : "Analyze this image and explain what is shown clearly.");
    const message = fileText
      ? `${baseMessage}\n\n[Attached File: ${fileName || "notes.txt"}]\n\`\`\`\n${fileText}\n\`\`\``
      : baseMessage;
    const displayUserContent = fileText
      ? `📄 ${fileName || "file"} — ${baseMessage}`
      : baseMessage;

    const supabase = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    // Verify the actual user with Supabase Auth.
    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }

    // Run rate limit check and conversation fetch in parallel to reduce latency.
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
      console.error(
        "Rate limit RPC error:",
        quotaError.code,
        quotaError.message,
        quotaError.details,
        quotaError.hint
      );
      return errorResponse("Usage protection is unavailable.", 503);
    }

    if (!allowed) {
      return errorResponse(
        "You've reached 10 AI messages per minute. Please wait.",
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

    // Keep a limited amount of recent context.
    const recentHistory = history.slice(-20);
    const currentParts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    if (parsedImage) {
      currentParts.push({ inlineData: parsedImage });
    }
    currentParts.push({ text: message });

    const contents = [
      ...recentHistory.map((item) => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: item.content }],
      })),
      { role: "user" as const, parts: currentParts },
    ];

    const ai = getAiClient(apiKey);
    const modelsToTry =
      primaryModel === "gemini-3.5-flash-lite"
        ? [primaryModel, "gemini-3.1-flash-lite"]
        : [primaryModel, "gemini-3.5-flash-lite"];

    let stream: AsyncGenerator<{ text?: string }> | null = null;
    let lastError: unknown = null;

    for (const candidateModel of modelsToTry) {
      try {
        stream = await ai.models.generateContentStream({
          model: candidateModel,
          contents,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            temperature: 0.7,
            maxOutputTokens: 4096,
          },
        });
        break;
      } catch (err) {
        lastError = err;
        console.warn(`Model ${candidateModel} failed, trying fallback:`, err);
      }
    }

    if (!stream) {
      throw lastError ?? new Error("All AI models failed.");
    }

    const encoder = new TextEncoder();
    const userId = authData.user.id;

    const readable = new ReadableStream({
      async start(controller) {
        let answer = "";
        try {
          for await (const chunk of stream) {
            const delta = chunk.text || "";
            if (delta) {
              answer += delta;
              controller.enqueue(
                encoder.encode(JSON.stringify({ delta }) + "\n")
              );
            }
          }

          const finalAnswer = answer.trim();
          if (!finalAnswer) {
            controller.enqueue(
              encoder.encode(
                JSON.stringify({ error: "AI returned an empty answer." }) + "\n"
              )
            );
            controller.close();
            return;
          }

          const newHistory: Message[] = [
            ...history,
            {
              role: "user",
              content: displayUserContent,
              ...(imageData ? { image: imageData } : {}),
            },
            { role: "assistant", content: finalAnswer },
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
              .eq("user_id", userId);

            if (error) {
              console.error(error);
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({ error: "Could not save AI response." }) + "\n"
                )
              );
              controller.close();
              return;
            }
          } else {
            const { data, error } = await supabase
              .from("conversations")
              .insert({
                user_id: userId,
                title: (parsedImage
                  ? `🖼 ${baseMessage}`
                  : fileText
                    ? `📄 ${fileName || "file"}: ${baseMessage}`
                    : baseMessage
                ).slice(0, 70),
                messages: newHistory,
              })
              .select("id")
              .single();

            if (error || !data) {
              console.error(error);
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({ error: "Could not create conversation." }) +
                    "\n"
                )
              );
              controller.close();
              return;
            }

            savedChatId = data.id;
          }

          controller.enqueue(
            encoder.encode(
              JSON.stringify({ done: true, chatId: savedChatId }) + "\n"
            )
          );
        } catch (error) {
          console.error("ASTRION AI stream error:", error);
          controller.enqueue(
            encoder.encode(
              JSON.stringify({
                error: "AI service is temporarily unavailable. Please try again.",
              }) + "\n"
            )
          );
        } finally {
          controller.close();
        }
      },
    });

    return new NextResponse(readable, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error) {
    console.error("ASTRION AI error:", error);
    return errorResponse(
      "AI service is temporarily unavailable. Please try again.",
      500
    );
  }
}
