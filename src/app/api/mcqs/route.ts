import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI, Type } from "@google/genai";
import { persistDataUrlToStorage } from "@/lib/media-storage";
import {
  escapePromptDelimiters,
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  RequestValidationError,
} from "@/lib/security";

type McqQuestion = {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
};

type McqQuiz = {
  title: string;
  questions: McqQuestion[];
};

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
  mcqs?: McqQuiz;
};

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
    mimeType: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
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

    const body = await readJsonBodySafe(request, 6 * 1024 * 1024);
    const topic = String(body.topic || "").trim();
    const chatId = body.chatId ? String(body.chatId) : null;
    const imageData = typeof body.imageData === "string" ? body.imageData : "";
    const fileText = typeof body.fileText === "string" ? body.fileText.slice(0, 20000) : "";
    const fileName = typeof body.fileName === "string" ? body.fileName.slice(0, 120) : "";

    if ((!topic && !imageData && !fileText) || topic.length > 4000) {
      return errorResponse("Topic must be 1–4000 characters.", 400);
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
      console.error("MCQs rate limit RPC error:", quotaError);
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

    const countMatch = topic.match(/\b(\d{1,2})\s*(?:mcqs?|questions?|sawal|q)\b/i);
    const requestedCount = countMatch
      ? Math.min(20, Math.max(3, Number(countMatch[1])))
      : 5;

    const recentHistory = history.slice(-8);
    const previousImage =
      !parsedImage
        ? [...recentHistory]
            .reverse()
            .map((m) => (m.image ? parseDataUrl(m.image) : null))
            .find((img) => img !== null) ?? null
        : null;
    const contextImage = parsedImage ?? previousImage;

    const difficultyMatch = topic.match(/\b(easy|beginner|medium|hard|difficult|advanced|tough|mdcat|ecat|neet|jee|upsc|exam)\b/i);
    const difficultyLabel = difficultyMatch ? difficultyMatch[1].toUpperCase() : "SMART MIX";

    const safeFileName = escapePromptDelimiters(fileName || "notes.txt").slice(0, 120);
    const safeFileText = escapePromptDelimiters(fileText);
    const safeTopic = escapePromptDelimiters(topic);

    const notesSection = fileText
      ? `\n\nUse the following uploaded notes/document (${safeFileName}):\n"""\n${safeFileText}\n"""`
      : "";

    const promptText = contextImage
      ? `Create ${requestedCount} high-quality ${difficultyLabel} multiple choice questions based on this image${
          safeTopic ? ` and request: "${safeTopic}"` : ""
        }.${notesSection} Do not repeat exact previous questions if earlier quizzes exist in history. Match the language requested by the user (English, Hindi, or Roman Urdu).`
      : fileText
        ? `Create ${requestedCount} high-quality ${difficultyLabel} multiple choice questions from the attached notes${
            safeTopic ? ` with focus on: "${safeTopic}"` : ""
          }.${notesSection} Match the language requested by the user (English, Hindi, or Roman Urdu).`
        : `Create ${requestedCount} high-quality ${difficultyLabel} multiple choice questions for: "${safeTopic}". If the prompt refers to the ongoing conversation (e.g. "is par", "on this", "more mcqs"), base the quiz on our recent chat messages without repeating earlier questions. Match the language requested by the user (English, Hindi, or Roman Urdu).`;

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    if (contextImage) {
      parts.push({ inlineData: contextImage });
    }
    parts.push({ text: promptText });

    const contents = [
      ...recentHistory.map((item) => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: item.content }],
      })),
      { role: "user" as const, parts },
    ];

    const ai = getAiClient(apiKey);
    const modelsToTry = Array.from(
      new Set([
        primaryModel,
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.6-flash",
        "gemini-3.7-flash",
      ])
    );

    let resultText = "";
    let lastError: unknown = null;
    const mcqStart = Date.now();

    for (const candidateModel of modelsToTry) {
      if (Date.now() - mcqStart > 18_000) break;
      try {
        const result = await Promise.race([
          ai.models.generateContent({
            model: candidateModel,
            contents,
            config: {
              systemInstruction:
                "You are ASTRION AI Quiz Master. Generate accurate, clear multiple choice questions with exactly 4 distinct options per question, one unambiguously correct answer index (0-3), and a concise helpful explanation.",
              temperature: 0.5,
              maxOutputTokens: 4096,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  questions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        correctIndex: { type: Type.INTEGER },
                        explanation: { type: Type.STRING },
                      },
                      required: [
                        "question",
                        "options",
                        "correctIndex",
                        "explanation",
                      ],
                    },
                  },
                },
                required: ["title", "questions"],
              },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`${candidateModel} MCQ timeout`)), 7000)
          ),
        ]);
        resultText = result.text?.trim() || "";
        if (resultText) break;
      } catch (err) {
        lastError = err;
        console.warn(`MCQs model ${candidateModel} failed, trying fallback:`, err);
      }
    }

    if (!resultText) {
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
                  'Return ONLY valid JSON with shape {"title": string, "questions": [{"question": string, "options": [string,string,string,string], "correctIndex": number, "explanation": string}]}.',
              },
              { role: "user", content: promptText },
            ],
          }),
          signal: AbortSignal.timeout(22_000),
        });
        if (polRes.ok) {
          const polData = (await polRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const raw = polData.choices?.[0]?.message?.content?.trim() || "";
          const jsonMatch = raw.match(/\{[\s\S]*\}/);
          if (jsonMatch) resultText = jsonMatch[0];
        }
      } catch (polErr) {
        console.warn("Pollinations MCQ fallback failed:", polErr);
      }
    }

    const rawJson = resultText;
    if (!rawJson) {
      if (lastError) throw lastError;
      return errorResponse("Could not generate MCQs.", 502);
    }

    const parsed = JSON.parse(rawJson) as McqQuiz;
    const sanitizedQuestions = (parsed.questions || [])
      .filter((q) => q.question && Array.isArray(q.options) && q.options.length >= 2)
      .map((q) => {
        const opts = q.options.slice(0, 4);
        while (opts.length < 4) opts.push("None of the above");
        const safeIdx =
          typeof q.correctIndex === "number" &&
          q.correctIndex >= 0 &&
          q.correctIndex < opts.length
            ? q.correctIndex
            : 0;
        return {
          question: String(q.question).trim(),
          options: opts.map((o) => String(o).trim()),
          correctIndex: safeIdx,
          explanation: String(q.explanation || "").trim(),
        };
      });

    if (sanitizedQuestions.length === 0) {
      return errorResponse("No valid MCQs were generated.", 502);
    }

    const quiz: McqQuiz = {
      title: String(parsed.title || topic || "Live MCQs Test").trim(),
      questions: sanitizedQuestions,
    };

    const userDisplay = fileText
      ? `[MCQs] 📄 ${fileName || "notes"}${topic ? ` — ${topic}` : ""}`
      : topic
        ? `[MCQs] ${topic}`
        : "[MCQs] From uploaded image";
    const assistantSummary = `Live MCQs Test: ${quiz.title} (${quiz.questions.length} questions)`;

    const storedImage = imageData
      ? await persistDataUrlToStorage(imageData, authData.user.id, "images")
      : "";

    const newHistory: Message[] = [
      ...history,
      {
        role: "user",
        content: userDisplay,
        ...(storedImage ? { image: storedImage } : {}),
      },
      { role: "assistant", content: assistantSummary, mcqs: quiz },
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
        return errorResponse("Could not save MCQs test.", 500);
      }
    } else {
      const { data, error } = await supabase
        .from("conversations")
        .insert({
          user_id: authData.user.id,
          title: `☑ ${quiz.title.slice(0, 65)}`,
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
      mcqs: quiz,
      summary: assistantSummary,
    });
  } catch (error) {
    if (error instanceof RequestValidationError) {
      return errorResponse(error.message, error.status);
    }
    console.error("ASTRION MCQs error:", error);
    return errorResponse(
      "Could not generate MCQs right now. Please try again.",
      500
    );
  }
}
