import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";
import {
  checkMemoryRateLimit,
  escapePromptDelimiters,
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  RequestValidationError,
} from "@/lib/security";
import type {
  SavedWebsiteItem,
  WebsitePack,
  WebsiteTemplate,
  WebsiteTheme,
} from "@/lib/website-types";

export const maxDuration = 60;

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
  websitePack?: WebsitePack;
};

const VALID_TEMPLATES = new Set<WebsiteTemplate>([
  "auto",
  "aitool",
  "landing",
  "ecommerce",
  "portfolio",
  "saas",
  "restaurant",
  "dashboard",
]);

const VALID_THEMES = new Set<WebsiteTheme>([
  "auto",
  "dark-glass",
  "clean-light",
  "neon-cyber",
  "minimal",
]);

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

function extractWebsiteFromOutput(
  rawText: string,
  fallbackTitle: string
): { title: string; summary: string; html: string } | null {
  let cleaned = rawText.trim();

  // Extract optional metadata comments before stripping code fences
  const titleMatch = cleaned.match(/<!--\s*ASTRION_TITLE:\s*(.+?)\s*-->/i);
  const summaryMatch = cleaned.match(/<!--\s*ASTRION_SUMMARY:\s*(.+?)\s*-->/i);

  // Strip markdown fences if present
  const fenceMatch = cleaned.match(/```(?:html|htm)?\s*\n?([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  const docIdx = cleaned.search(/<!doctype\s+html|<html[\s>]/i);
  if (docIdx === -1) return null;

  let html = cleaned.slice(docIdx).trim();
  const closeIdx = html.toLowerCase().lastIndexOf("</html>");
  if (closeIdx !== -1) {
    html = html.slice(0, closeIdx + 7);
  } else {
    // Ensure truncated output still closes cleanly if near end
    if (!html.toLowerCase().includes("</body>")) html += "\n</body>";
    html += "\n</html>";
  }

  if (html.length < 180) return null;

  const h1OrTitle =
    html.match(/<title>([^<]{2,80})<\/title>/i)?.[1]?.trim() ||
    fallbackTitle ||
    "Custom Website";

  return {
    title: (titleMatch?.[1]?.trim() || h1OrTitle).slice(0, 80),
    summary: (
      summaryMatch?.[1]?.trim() ||
      `Built a responsive, self-contained HTML5 website & interactive web app for "${h1OrTitle}".`
    ).slice(0, 260),
    html,
  };
}

const WEBSITE_SYSTEM_INSTRUCTION = `You are ASTRION Website & AI Tool Architect — an elite senior frontend engineer and product designer.
You build complete, stunning, interactive, production-grade websites AND interactive AI tools/web apps as a single self-contained HTML5 document.

STRICT TECHNICAL RULES:
1. Output format ONLY:
   First two comment lines:
   <!-- ASTRION_TITLE: Short crisp project title (2-6 words) -->
   <!-- ASTRION_SUMMARY: 1 sentence describing what was built and its interactive features -->
   Followed immediately by the complete <!DOCTYPE html>...</html> document. Do NOT wrap in markdown code fences or add extra commentary outside the HTML.
2. 100% SELF-CONTAINED:
   - Put ALL CSS inside <style> in <head> and ALL JavaScript inside <script> before </body>.
   - Do NOT reference ANY external CDN scripts, external CSS frameworks (no Tailwind CDN, no Bootstrap CDN, no FontAwesome CDN), or external image URLs that can fail or be blocked by strict CSP.
   - Use crisp inline <svg> icons/illustrations, CSS gradients, glassmorphism, grid/flexbox layouts, and responsive media queries.
3. REAL WORKING INTERACTIVITY (ZERO DEAD BUTTONS):
   - Every button, tab, search bar, filter, modal, form, toggle, cart, calculator, or AI tool control MUST actually work with vanilla JavaScript.
   - If the user asks for an AI Tool (e.g. Prompt Generator, Text Summarizer, Resume/Bio Builder, Idea Generator, Code/JSON Tool, Quiz Maker, Study Helper, Expense/Budget Tracker, Fitness/BMI Planner, Chatbot UI, etc.), implement real, rich, instant client-side processing, smart templates/heuristics, live output cards, copy-to-clipboard, export/download, and localStorage history so the tool genuinely works!
   - If the user asks for a Website (E-Commerce, Portfolio, SaaS, Restaurant, Agency, School, Blog, Dashboard, Booking, etc.), include realistic domain-specific copy, interactive navigation/drawers, working filters/carts/calculators/forms with instant toast feedback, and mobile responsiveness.
4. LANGUAGE SUPPORT:
   - Understand English, Hindi, and Roman Urdu prompts effortlessly (e.g. "dukhan ki website bnao", "ai tool banao", "portfolio dark theme me"). Match the website UI copy language to what the user requested (default to English unless user asks for Urdu/Hindi/Roman Urdu copy).
5. SAFETY:
   - Never generate phishing pages, fake login credential harvesters mimicking real brands (like fake PayPal/Google/bank logins), or malicious scripts.`;

export async function GET(request: NextRequest) {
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

    const rl = checkMemoryRateLimit(`website-list:${authData.user.id}`, 40, 60_000);
    if (!rl.allowed) {
      return errorResponse("Too many requests. Please slow down.", 429);
    }

    const { data: rows, error: listErr } = await supabase
      .from("conversations")
      .select("id, messages, updated_at")
      .eq("user_id", authData.user.id)
      .order("updated_at", { ascending: false })
      .limit(40);

    if (listErr) {
      console.error("List websites error:", listErr);
      return errorResponse("Could not load saved websites.", 500);
    }

    const websites: SavedWebsiteItem[] = [];
    for (const row of rows || []) {
      const msgs = Array.isArray(row.messages)
        ? (row.messages as Message[])
        : [];
      for (let i = msgs.length - 1; i >= 0; i--) {
        const msg = msgs[i];
        if (msg?.role === "assistant" && msg.websitePack?.html) {
          websites.push({
            id: `${row.id}-${i}`,
            chatId: String(row.id),
            websitePack: msg.websitePack,
            updatedAt:
              typeof row.updated_at === "string" ? row.updated_at : undefined,
          });
          break;
        }
      }
    }

    return NextResponse.json({ websites });
  } catch (error) {
    console.error("Website library GET error:", error);
    return errorResponse("Could not load saved websites.", 500);
  }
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
    const prompt = String(body.prompt || "").trim();
    const rawTemplate = String(body.template || "auto").trim() as WebsiteTemplate;
    const rawTheme = String(body.theme || "auto").trim() as WebsiteTheme;
    const template: WebsiteTemplate = VALID_TEMPLATES.has(rawTemplate)
      ? rawTemplate
      : "auto";
    const theme: WebsiteTheme = VALID_THEMES.has(rawTheme) ? rawTheme : "auto";
    const currentHtml =
      typeof body.currentHtml === "string"
        ? body.currentHtml.slice(0, 180_000)
        : "";
    const chatId = body.chatId ? String(body.chatId) : null;
    const imageData = typeof body.imageData === "string" ? body.imageData : "";

    if ((!prompt && !imageData) || prompt.length > 8000) {
      return errorResponse("Prompt must be 1–8000 characters.", 400);
    }

    if (imageData && imageData.length > 5_500_000) {
      return errorResponse("Reference image is too large (max ~4 MB).", 400);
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
      console.error("Website builder rate limit RPC error:", quotaError);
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

    const safePrompt = escapePromptDelimiters(prompt);
    const themeInstruction =
      theme === "dark-glass"
        ? "Visual Theme: Deep dark midnight glassmorphism (#080b14 background, glowing #8775ff / #38bdf8 accents, frosted borders)."
        : theme === "clean-light"
          ? "Visual Theme: Crisp modern light mode (#f8fafc background, #0f172a ink, clean elevated white cards, vibrant indigo/emerald accents)."
          : theme === "neon-cyber"
            ? "Visual Theme: Futuristic neon cyberpunk dark (#050811, electric cyan/magenta/violet glows, crisp geometric borders)."
            : theme === "minimal"
              ? "Visual Theme: Ultra-clean editorial minimalism (generous whitespace, refined typography hierarchy, subtle hairline borders)."
              : "Visual Theme: Choose the most fitting modern palette for the user's project.";

    const templateInstruction =
      template === "aitool"
        ? "Category: Interactive AI Tool / Web Utility (include real working input controls, instant processing/generation logic, copy/export buttons, presets, and localStorage history)."
        : template === "auto"
          ? "Category: Automatically match the best architecture (full multi-section Website or interactive AI Tool) for the request."
          : `Category: ${template.toUpperCase()} website with complete interactive features for this domain.`;

    const buildInstruction = currentHtml
      ? `UPDATE THE EXISTING WEBSITE BELOW based on the user's modification request. Preserve all existing working features that weren't asked to change, and return the COMPLETE updated <!DOCTYPE html>...</html> document.\n\nModification Request: "${safePrompt}"\n${templateInstruction}\n${themeInstruction}\n\nExisting HTML:\n${currentHtml}`
      : `Build a complete, visually stunning, interactive website or AI tool for this request:\n"${safePrompt || "Build a sleek modern AI productivity tool website based on the reference image."}"\n\n${templateInstruction}\n${themeInstruction}\n\nEnsure every button, tab, form, search, filter, modal, or tool action works end-to-end with vanilla JavaScript.`;

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    if (parsedImage) {
      parts.push({ inlineData: parsedImage });
    }
    parts.push({ text: buildInstruction });

    const ai = getAiClient(apiKey);
    const modelsToTry = Array.from(
      new Set([
        primaryModel,
        "gemini-3.5-flash",
        "gemini-3.6-flash",
        "gemini-3.7-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
      ])
    );

    let extracted: { title: string; summary: string; html: string } | null =
      null;
    let lastError: unknown = null;
    const startedAt = Date.now();

    for (const candidateModel of modelsToTry) {
      if (Date.now() - startedAt > 36_000) break;
      try {
        const result = await Promise.race([
          ai.models.generateContent({
            model: candidateModel,
            contents: [{ role: "user", parts }],
            config: {
              systemInstruction: WEBSITE_SYSTEM_INSTRUCTION,
              temperature: 0.6,
              maxOutputTokens: 16384,
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`${candidateModel} website timeout`)),
              24_000
            )
          ),
        ]);
        const raw = result.text?.trim() || "";
        const parsed = extractWebsiteFromOutput(raw, prompt.slice(0, 60));
        if (parsed) {
          extracted = parsed;
          break;
        }
      } catch (err) {
        lastError = err;
        console.warn(`Website model ${candidateModel} failed, trying fallback:`, err);
      }
    }

    if (!extracted) {
      try {
        const polRes = await fetch("https://text.pollinations.ai/openai", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "openai",
            messages: [
              { role: "system", content: WEBSITE_SYSTEM_INSTRUCTION },
              { role: "user", content: buildInstruction },
            ],
          }),
          signal: AbortSignal.timeout(25_000),
        });
        if (polRes.ok) {
          const polData = (await polRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const raw = polData.choices?.[0]?.message?.content?.trim() || "";
          extracted = extractWebsiteFromOutput(raw, prompt.slice(0, 60));
        }
      } catch (polErr) {
        console.warn("Pollinations website fallback failed:", polErr);
      }
    }

    if (!extracted) {
      if (lastError) throw lastError;
      return errorResponse("Could not generate website code. Please try again.", 502);
    }

    const websitePack: WebsitePack = {
      title: extracted.title,
      summary: extracted.summary,
      html: extracted.html,
      template,
      theme,
      isAiTool:
        template === "aitool" ||
        /\b(ai\s*tool|tool|generator|calculator|converter|analyzer|summarizer|builder|assistant|utility|tracker)\b/i.test(
          prompt
        ),
    };

    const userDisplay = currentHtml
      ? `[Website Edit] ${prompt}`
      : `[Website] ${prompt || "From reference image"}`;
    const assistantSummary = `Built **${websitePack.title}** — ${websitePack.summary}`;

    const newHistory: Message[] = [
      ...history,
      { role: "user", content: userDisplay },
      { role: "assistant", content: assistantSummary, websitePack },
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
        return errorResponse("Could not save generated website.", 500);
      }
    } else {
      const { data, error } = await supabase
        .from("conversations")
        .insert({
          user_id: authData.user.id,
          title: `🌐 ${websitePack.title.slice(0, 65)}`,
          messages: newHistory,
        })
        .select("id")
        .single();

      if (error || !data) {
        console.error(error);
        return errorResponse("Could not create website conversation.", 500);
      }
      savedChatId = data.id;
    }

    return NextResponse.json({
      success: true,
      chatId: savedChatId,
      websitePack,
      summary: assistantSummary,
    });
  } catch (error) {
    if (error instanceof RequestValidationError) {
      return errorResponse(error.message, error.status);
    }
    console.error("ASTRION Website Builder error:", error);
    return errorResponse(
      "Could not build website right now. Please try again.",
      500
    );
  }
}
