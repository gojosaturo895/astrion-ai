import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";
import { WEBSITE_TOKEN_COST } from "@/lib/music-tokens";
import { checkAndDeductTokens, refundTokens } from "@/lib/token-wallet";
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
  WebsiteFile,
  WebsiteLanguage,
  WebsitePack,
  WebsiteTemplate,
  WebsiteTheme,
} from "@/lib/website-types";

export const maxDuration = 300;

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

const VALID_LANGUAGES = new Set<WebsiteLanguage>([
  "auto",
  "html-css-js",
  "php",
  "react",
  "python",
  "nodejs",
  "single-html",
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

function detectRequestedLanguage(
  prompt: string,
  explicit: WebsiteLanguage
): WebsiteLanguage {
  if (explicit !== "auto") return explicit;
  const lower = prompt.toLowerCase();
  if (/\b(php|laravel|mysql|mysqli|pdo|xampp)\b/.test(lower)) return "php";
  if (/\b(python|flask|fastapi|django)\b/.test(lower)) return "python";
  if (/\b(react|tsx|jsx|next\.?js)\b/.test(lower)) return "react";
  if (/\b(node\.?js|express)\b/.test(lower)) return "nodejs";
  return "html-css-js";
}

function inferFileLang(path: string, declared?: string): string {
  if (declared && declared.trim()) return declared.trim().toLowerCase();
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const map: Record<string, string> = {
    html: "html",
    htm: "html",
    css: "css",
    js: "javascript",
    mjs: "javascript",
    ts: "typescript",
    tsx: "tsx",
    jsx: "jsx",
    php: "php",
    py: "python",
    sql: "sql",
    json: "json",
    md: "markdown",
    txt: "text",
  };
  return map[ext] || "text";
}

function bundlePreviewFromFiles(
  files: WebsiteFile[],
  fallbackTitle: string
): string {
  const explicitPreview = files.find(
    (f) => f.path.toLowerCase() === "preview.html"
  );
  if (explicitPreview && /<html|<!doctype/i.test(explicitPreview.content)) {
    let html = explicitPreview.content.trim();
    if (!/<\/html>/i.test(html)) html += "\n</body>\n</html>";
    return html;
  }

  const htmlFile =
    files.find((f) => f.path.toLowerCase() === "index.html") ||
    files.find((f) => f.path.toLowerCase().endsWith(".html"));

  const cssFiles = files.filter((f) => f.path.toLowerCase().endsWith(".css"));
  const jsFiles = files.filter(
    (f) =>
      f.path.toLowerCase().endsWith(".js") &&
      !f.path.toLowerCase().includes("server")
  );

  if (htmlFile) {
    let html = htmlFile.content.trim();
    // Remove external relative CSS/JS tags so preview runs standalone inside srcDoc
    html = html
      .replace(/<link[^>]+href=["'](?:\.?\/)?[^"']+\.css["'][^>]*>/gi, "")
      .replace(
        /<script[^>]+src=["'](?:\.?\/)?[^"']+\.js["'][^>]*>\s*<\/script>/gi,
        ""
      );

    const combinedCss = cssFiles.map((f) => f.content).join("\n\n");
    const combinedJs = jsFiles.map((f) => f.content).join("\n\n");

    if (combinedCss.trim()) {
      const styleTag = `<style>\n${combinedCss}\n</style>`;
      if (/<\/head>/i.test(html)) {
        html = html.replace(/<\/head>/i, `${styleTag}\n</head>`);
      } else {
        html = `${styleTag}\n${html}`;
      }
    }

    if (combinedJs.trim()) {
      const scriptTag = `<script>\n${combinedJs}\n</script>`;
      if (/<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `${scriptTag}\n</body>`);
      } else {
        html = `${html}\n${scriptTag}`;
      }
    }

    if (!/<!doctype/i.test(html) && !/<html/i.test(html)) {
      html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${fallbackTitle}</title></head><body>${html}</body></html>`;
    } else if (!/<\/html>/i.test(html)) {
      html += "\n</body>\n</html>";
    }
    return html;
  }

  return "";
}

function parseProjectOutput(
  rawText: string,
  fallbackTitle: string
): {
  title: string;
  summary: string;
  html: string;
  files: WebsiteFile[];
} | null {
  const cleaned = rawText.trim();
  const titleMatch = cleaned.match(/<!--\s*ASTRION_TITLE:\s*(.+?)\s*-->/i);
  const summaryMatch = cleaned.match(/<!--\s*ASTRION_SUMMARY:\s*(.+?)\s*-->/i);

  const files: WebsiteFile[] = [];
  const fileBlockRegex =
    /<<<FILE\s+path=["']([^"']+)["'](?:\s+lang=["']([^"']+)["'])?\s*>>>([\s\S]*?)<<<END_FILE>>>/gi;

  let match: RegExpExecArray | null;
  while ((match = fileBlockRegex.exec(cleaned)) !== null) {
    const filePath = match[1].trim().replace(/^\/+/, "");
    const lang = inferFileLang(filePath, match[2]);
    let content = match[3].replace(/^\r?\n/, "").replace(/\r?\n$/, "");
    // Strip accidental markdown fences inside a file block
    const innerFence = content.match(/^```[a-z0-9_-]*\s*\n([\s\S]*?)\n```$/i);
    if (innerFence) content = innerFence[1];
    if (filePath && content.trim()) {
      files.push({ path: filePath, language: lang, content });
    }
  }

  // Handle truncated last <<<FILE>>> block if stream hit token limit right before <<<END_FILE>>>
  if (files.length === 0 || cleaned.lastIndexOf("<<<FILE") > cleaned.lastIndexOf("<<<END_FILE>>>")) {
    const lastOpen = cleaned.lastIndexOf("<<<FILE");
    if (lastOpen !== -1 && lastOpen > cleaned.lastIndexOf("<<<END_FILE>>>")) {
      const tail = cleaned.slice(lastOpen);
      const tailMatch = tail.match(
        /<<<FILE\s+path=["']([^"']+)["'](?:\s+lang=["']([^"']+)["'])?\s*>>>([\s\S]*)$/i
      );
      if (tailMatch && tailMatch[3].trim().length > 40) {
        const filePath = tailMatch[1].trim().replace(/^\/+/, "");
        files.push({
          path: filePath,
          language: inferFileLang(filePath, tailMatch[2]),
          content: tailMatch[3].replace(/^\r?\n/, "").trim(),
        });
      }
    }
  }

  if (files.length > 0) {
    const previewHtml = bundlePreviewFromFiles(files, fallbackTitle);
    const projectFiles = files.filter(
      (f) => f.path.toLowerCase() !== "preview.html"
    );
    const finalFiles =
      projectFiles.length > 0
        ? projectFiles
        : files;

    if (previewHtml && previewHtml.length >= 200) {
      const docTitle =
        previewHtml.match(/<title>([^<]{2,80})<\/title>/i)?.[1]?.trim() ||
        fallbackTitle ||
        "Custom Website";
      return {
        title: (titleMatch?.[1]?.trim() || docTitle).slice(0, 80),
        summary: (
          summaryMatch?.[1]?.trim() ||
          `Built multi-file project (${finalFiles.map((f) => f.path).join(", ")}) with live interactive preview.`
        ).slice(0, 260),
        html: previewHtml,
        files: finalFiles,
      };
    }
  }

  // Fallback: raw single HTML document (with or without markdown fences)
  let htmlOnly = cleaned;
  const fenceMatch = htmlOnly.match(/```(?:html|htm)?\s*\n?([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    htmlOnly = fenceMatch[1].trim();
  }
  const docIdx = htmlOnly.search(/<!doctype\s+html|<html[\s>]/i);
  if (docIdx === -1) return null;

  let html = htmlOnly.slice(docIdx).trim();
  const closeIdx = html.toLowerCase().lastIndexOf("</html>");
  if (closeIdx !== -1) {
    html = html.slice(0, closeIdx + 7);
  } else {
    if (!/<\/body>/i.test(html)) html += "\n</body>";
    html += "\n</html>";
  }

  if (html.length < 240) return null;

  const h1OrTitle =
    html.match(/<title>([^<]{2,80})<\/title>/i)?.[1]?.trim() ||
    fallbackTitle ||
    "Custom Website";

  return {
    title: (titleMatch?.[1]?.trim() || h1OrTitle).slice(0, 80),
    summary: (
      summaryMatch?.[1]?.trim() ||
      `Built interactive HTML5 website & app for "${h1OrTitle}".`
    ).slice(0, 260),
    html,
    files: [{ path: "index.html", language: "html", content: html }],
  };
}

function getStackSpec(stack: WebsiteLanguage): string {
  switch (stack) {
    case "php":
      return `STACK: PHP 8 + MySQL + HTML5 + CSS3 + Vanilla JavaScript.
Required files using <<<FILE path="..." lang="...">>> blocks:
1. path="index.php" lang="php" (full semantic PHP page with clean layout, forms, sessions/CSRF-safe structure, linking styles.css and app.js)
2. path="api.php" lang="php" (JSON REST endpoints with PDO prepared statements handling POST/GET actions for the app/tool)
3. path="config.php" lang="php" (clean PDO MySQL connection config using environment/placeholder constants)
4. path="database.sql" lang="sql" (CREATE TABLE statements + sample seed rows)
5. path="styles.css" lang="css" (complete polished responsive CSS with modern typography, cards, animations, mobile layout)
6. path="app.js" lang="javascript" (clean fetch + DOM interactivity + validation + toast feedback)
7. path="preview.html" lang="html" (MANDATORY: a 100% standalone interactive HTML+CSS+JS browser preview simulating the exact PHP + MySQL app in-memory with localStorage so the user can test every button, form, CRUD action, and AI tool live in the browser preview!)`;

    case "python":
      return `STACK: Python (Flask) + HTML5 + CSS3 + Vanilla JavaScript.
Required files using <<<FILE path="..." lang="...">>> blocks:
1. path="app.py" lang="python" (complete Flask backend with routes, JSON API endpoints, and AI/tool processing logic)
2. path="templates/index.html" lang="html" (complete semantic HTML page linking static/styles.css and static/app.js)
3. path="static/styles.css" lang="css" (complete responsive CSS)
4. path="static/app.js" lang="javascript" (complete interactive frontend JS calling the Flask endpoints + UI state)
5. path="requirements.txt" lang="text" (Flask dependencies)
6. path="preview.html" lang="html" (MANDATORY: a 100% standalone interactive HTML+CSS+JS browser preview simulating the exact Flask app in-memory with localStorage so every button and tool works live in the browser preview!)`;

    case "react":
      return `STACK: React (TypeScript JSX) + Modern CSS + Preview Bundle.
Required files using <<<FILE path="..." lang="...">>> blocks:
1. path="src/App.tsx" lang="tsx" (clean modular React TypeScript component with hooks, state, forms, and interactive features)
2. path="src/styles.css" lang="css" (complete responsive CSS styling)
3. path="package.json" lang="json" (React dependencies)
4. path="preview.html" lang="html" (MANDATORY: a 100% standalone interactive HTML+CSS+JS browser preview implementing the exact same UI, styles, and working interactivity in vanilla JS so it runs instantly in the browser iframe without build tools!)`;

    case "nodejs":
      return `STACK: Node.js + Express + HTML5 + CSS3 + Vanilla JavaScript.
Required files using <<<FILE path="..." lang="...">>> blocks:
1. path="server.js" lang="javascript" (complete Express server serving public/ and REST API endpoints)
2. path="package.json" lang="json" (Express dependencies & scripts)
3. path="public/index.html" lang="html" (semantic HTML linking styles.css and app.js)
4. path="public/styles.css" lang="css" (complete responsive CSS)
5. path="public/app.js" lang="javascript" (interactive frontend JS)
6. path="preview.html" lang="html" (MANDATORY: a 100% standalone interactive HTML+CSS+JS browser preview simulating the backend state in-memory + localStorage so every feature works live in the browser iframe!)`;

    case "single-html":
      return `STACK: Single-File HTML5 + CSS3 + Vanilla JavaScript.
Output ONE file block:
1. path="index.html" lang="html" (complete self-contained <!DOCTYPE html> with rich <style> and complete working <script>)`;

    case "html-css-js":
    default:
      return `STACK: Modular Web (HTML5 + CSS3 + JavaScript).
Required files using <<<FILE path="..." lang="...">>> blocks:
1. path="index.html" lang="html" (complete semantic HTML5 linking <link rel="stylesheet" href="styles.css"> and <script src="app.js" defer></script> — all real sections, cards, modals, forms, inline SVG icons)
2. path="styles.css" lang="css" (complete polished responsive CSS3: CSS variables, modern layout grid/flex, glass/elevated cards, hover transitions, mobile breakpoints)
3. path="app.js" lang="javascript" (complete, clean, bug-free vanilla JavaScript implementing EVERY button, tab, filter, search, cart, modal, calculator, localStorage save, and AI tool logic with zero dead buttons!)`;
  }
}

const WEBSITE_SYSTEM_INSTRUCTION = `You are ASTRION Website & AI Tool Architect — an elite senior full-stack web developer and UI/UX designer.
You build complete, polished, genuinely interactive websites and AI tools in HTML, CSS, JavaScript, PHP, Python, React, and Node.js.

CRITICAL QUALITY RULES:
1. FORMAT:
   First output two metadata comment lines:
   <!-- ASTRION_TITLE: Short project title (2-6 words) -->
   <!-- ASTRION_SUMMARY: 1 sentence describing what was built and its working features -->
   Then output each project file wrapped EXACTLY as:
   <<<FILE path="filename.ext" lang="language">>>
   ...complete working file code (NO truncation, NO "// TODO", NO "...rest of code")...
   <<<END_FILE>>>
2. ZERO DEAD BUTTONS & REAL WORKING LOGIC:
   - Every navigation link, tab, filter, search bar, form submit, modal, cart drawer, calculator, dark/light toggle, copy button, and export button MUST work properly.
   - If the request is an AI Tool (e.g. Prompt Generator, Text Summarizer, Bio/Resume Builder, Code Formatter, Study Quiz Maker, Expense Tracker, Password/Color Studio, Chatbot UI, Content Planner), implement rich, instant client-side processing, realistic smart templates/heuristics, live output panels, copy/export buttons, and localStorage history.
   - If the request is a Website (Shop/E-Commerce, Portfolio, SaaS, Restaurant, Agency, Booking, Blog, Dashboard), include rich domain-realistic content, crisp inline <svg> graphics/icons (NEVER use broken external image URLs or external CDN scripts like Tailwind CDN / FontAwesome CDN), and interactive workflows.
3. SELF-CONTAINED PREVIEW RULE:
   - The browser preview (either index.html + styles.css + app.js combined, or preview.html for PHP/Python/React/Node) MUST NOT depend on any external CDN <script> or external <link rel="stylesheet">. Use pure CSS + vanilla JS + inline <svg>.
4. MULTI-LANGUAGE SUPPORT:
   - Understand English, Hindi, and Roman Urdu prompts effortlessly (e.g. "dukhan ki website bnao", "php me login aur dashboard banao", "ai tool banao"). Match website copy to the language requested by the user.
5. SAFETY:
   - Never build credential-harvesting phishing clones of real brands.`;

async function streamGeminiProject(
  ai: GoogleGenAI,
  modelsToTry: string[],
  parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  >
): Promise<{ raw: string; lastError: unknown }> {
  let lastError: unknown = null;
  const startedAt = Date.now();

  for (const candidateModel of modelsToTry) {
    if (Date.now() - startedAt > 95_000) break;
    try {
      const stream = await Promise.race([
        ai.models.generateContentStream({
          model: candidateModel,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction: WEBSITE_SYSTEM_INSTRUCTION,
            temperature: 0.55,
            maxOutputTokens: 16384,
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`${candidateModel} open timeout`)),
            10_000
          )
        ),
      ]);

      const iterator = stream[Symbol.asyncIterator]();
      let fullText = "";
      const streamDeadline = Date.now() + 55_000;
      let firstChunkDone = false;

      while (Date.now() < streamDeadline) {
        const waitMs = firstChunkDone
          ? Math.min(18_000, Math.max(1000, streamDeadline - Date.now()))
          : Math.min(12_000, Math.max(1000, streamDeadline - Date.now()));
        const step = await Promise.race([
          iterator.next(),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`${candidateModel} chunk timeout`)),
              waitMs
            )
          ),
        ]);
        if (step.done) break;
        const chunk = step.value?.text || "";
        if (chunk) {
          firstChunkDone = true;
          fullText += chunk;
        }
      }

      if (fullText.trim().length > 200) {
        return { raw: fullText.trim(), lastError };
      }
    } catch (err) {
      lastError = err;
      console.warn(`Website model ${candidateModel} failed, trying fallback:`, err);
    }
  }

  return { raw: "", lastError };
}

async function generateWithPollinationsFallback(
  buildInstruction: string
): Promise<string> {
  const pollinationsKey = process.env.POLLINATIONS_API_KEY || "";
  const targets: Array<{ endpoint: string; headers: Record<string, string> }> =
    pollinationsKey
      ? [
          {
            endpoint: "https://gen.pollinations.ai/v1/chat/completions",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${pollinationsKey}`,
            },
          },
          {
            endpoint: "https://text.pollinations.ai/openai",
            headers: { "Content-Type": "application/json" },
          },
        ]
      : [
          {
            endpoint: "https://text.pollinations.ai/openai",
            headers: { "Content-Type": "application/json" },
          },
        ];

  for (const target of targets) {
    try {
      const res = await fetch(target.endpoint, {
        method: "POST",
        headers: target.headers,
        body: JSON.stringify({
          model: "openai",
          messages: [
            { role: "system", content: WEBSITE_SYSTEM_INSTRUCTION },
            { role: "user", content: buildInstruction },
          ],
          temperature: 0.55,
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content?.trim() || "";
      if (raw.length > 200) return raw;
    } catch (err) {
      console.warn("Pollinations website fallback attempt failed:", err);
    }
  }
  return "";
}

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
    const rawStack = String(body.stack || "auto").trim() as WebsiteLanguage;
    const template: WebsiteTemplate = VALID_TEMPLATES.has(rawTemplate)
      ? rawTemplate
      : "auto";
    const theme: WebsiteTheme = VALID_THEMES.has(rawTheme) ? rawTheme : "auto";
    const requestedStack: WebsiteLanguage = VALID_LANGUAGES.has(rawStack)
      ? rawStack
      : "auto";
    const resolvedStack = detectRequestedLanguage(prompt, requestedStack);

    const currentHtml =
      typeof body.currentHtml === "string"
        ? body.currentHtml.slice(0, 180_000)
        : "";
    const currentFilesRaw = Array.isArray(body.currentFiles)
      ? (body.currentFiles as WebsiteFile[]).slice(0, 12)
      : [];
    const currentFiles = currentFilesRaw
      .filter(
        (f) =>
          f &&
          typeof f.path === "string" &&
          typeof f.content === "string" &&
          f.path.trim() &&
          f.content.trim()
      )
      .map((f) => ({
        path: f.path.trim().slice(0, 80),
        language: inferFileLang(f.path, f.language),
        content: f.content.slice(0, 60_000),
      }));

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

    const tokenCharge = await checkAndDeductTokens(
      authData.user.id,
      authData.user.email,
      WEBSITE_TOKEN_COST,
      "create a website or AI tool"
    );
    if (!tokenCharge.ok) {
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

    const safePrompt = escapePromptDelimiters(prompt);
    const themeInstruction =
      theme === "dark-glass"
        ? "Visual Theme: Deep midnight dark glassmorphism (#080b14 bg, #131a2b cards, glowing #8775ff & #38bdf8 accents, crisp borders)."
        : theme === "clean-light"
          ? "Visual Theme: Modern clean light mode (#f8fafc bg, #0f172a ink, crisp white elevated cards, indigo/emerald accents)."
          : theme === "neon-cyber"
            ? "Visual Theme: Futuristic neon cyberpunk (#050811 bg, electric cyan/magenta/violet accents, bold contrast)."
            : theme === "minimal"
              ? "Visual Theme: Refined editorial minimalism (generous whitespace, clean typography hierarchy, subtle hairline borders)."
              : "Visual Theme: Pick the highest-craft modern palette suited for this project.";

    const templateInstruction =
      template === "aitool"
        ? "Category: Interactive AI Tool / Web Utility (include real working input controls, instant processing/generation logic, preset examples, copy/export buttons, and localStorage history)."
        : template === "auto"
          ? "Category: Automatically design a complete, feature-rich Website or interactive AI Tool tailored to the prompt."
          : `Category: ${template.toUpperCase()} website with complete realistic content and interactive workflows.`;

    const stackSpec = getStackSpec(resolvedStack);

    const existingProjectContext =
      currentFiles.length > 0
        ? currentFiles
            .map(
              (f) =>
                `<<<FILE path="${f.path}" lang="${f.language}">>>\n${f.content}\n<<<END_FILE>>>`
            )
            .join("\n\n")
        : currentHtml
          ? `<<<FILE path="index.html" lang="html">>>\n${currentHtml}\n<<<END_FILE>>>`
          : "";

    const buildInstruction = existingProjectContext
      ? `UPDATE THE EXISTING PROJECT BELOW according to the user's change request. Keep all working features and output the COMPLETE updated files (including preview.html if using PHP/Python/React/Node).\n\nModification Request: "${safePrompt}"\n${stackSpec}\n${templateInstruction}\n${themeInstruction}\n\nExisting Project Files:\n${existingProjectContext}`
      : `Build a complete, visually polished, bug-free, interactive website or AI tool for this request:\n"${safePrompt || "Build a sleek modern AI productivity tool website based on the reference image."}"\n\n${stackSpec}\n${templateInstruction}\n${themeInstruction}\n\nMake sure the layout looks like a senior designer built it (proper spacing, responsive CSS, clear typography, rich sections, inline SVG icons) and EVERY button, tab, form, and interactive tool feature actually works.`;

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
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.6-flash",
        "gemini-3.7-flash",
        "gemma-4-26b-a4b-it",
      ])
    );

    let extracted: ReturnType<typeof parseProjectOutput> = null;
    const streamAttempt = await streamGeminiProject(ai, modelsToTry, parts);
    if (streamAttempt.raw) {
      extracted = parseProjectOutput(streamAttempt.raw, prompt.slice(0, 60));
    }

    if (!extracted) {
      const polRaw = await generateWithPollinationsFallback(buildInstruction);
      if (polRaw) {
        extracted = parseProjectOutput(polRaw, prompt.slice(0, 60));
      }
    }

    // Quality check: if preview HTML came out missing <script> or <style> or truncated, run one repair pass
    if (
      extracted &&
      (!/<style[\s>]/i.test(extracted.html) ||
        !/<script[\s>]/i.test(extracted.html) ||
        extracted.html.length < 1000)
    ) {
      const repairPrompt = `Fix and enhance this generated web project so that:
1. All CSS is rich, complete, and responsive.
2. All JavaScript interactivity works cleanly with zero dead buttons.
3. Preserve all requested language files (${resolvedStack}) AND include a complete runnable preview.

Original request: "${safePrompt}"
Current output:
${extracted.files.map((f) => `<<<FILE path="${f.path}" lang="${f.language}">>>\n${f.content}\n<<<END_FILE>>>`).join("\n\n")}`;

      const repairAttempt = await streamGeminiProject(ai, modelsToTry.slice(0, 3), [
        { text: repairPrompt },
      ]);
      if (repairAttempt.raw) {
        const repaired = parseProjectOutput(repairAttempt.raw, extracted.title);
        if (repaired && repaired.html.length > extracted.html.length) {
          extracted = repaired;
        }
      }
    }

    if (!extracted) {
      if (tokenCharge.tokensSpent > 0) {
        await refundTokens(
          authData.user.id,
          tokenCharge.walletMeta,
          tokenCharge.previousTokens
        );
      }
      if (streamAttempt.lastError) throw streamAttempt.lastError;
      return errorResponse(
        "Could not generate website code. Please try again.",
        502
      );
    }

    const websitePack: WebsitePack = {
      title: extracted.title,
      summary: extracted.summary,
      html: extracted.html,
      files: extracted.files,
      stack: resolvedStack,
      template,
      theme,
      isAiTool:
        template === "aitool" ||
        /\b(ai\s*tool|tool|generator|calculator|converter|analyzer|summarizer|builder|assistant|utility|tracker)\b/i.test(
          prompt
        ),
    };

    const userDisplay = existingProjectContext
      ? `[Website Edit · ${resolvedStack}] ${prompt}`
      : `[Website · ${resolvedStack}] ${prompt || "From reference image"}`;
    const assistantSummary = `Built **${websitePack.title}** (${resolvedStack.toUpperCase()} · ${extracted.files.length} file${extracted.files.length > 1 ? "s" : ""}) — ${websitePack.summary}`;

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
      tokensRemaining: tokenCharge.tokensRemaining,
      tokensSpent: tokenCharge.tokensSpent,
      isInfinite: tokenCharge.isInfinite,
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
