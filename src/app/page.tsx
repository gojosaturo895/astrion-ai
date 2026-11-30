"use client";
/* eslint-disable @next/next/no-img-element */

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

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

type Chat = {
  id: string;
  title: string;
  updated_at: string;
  messages?: Message[];
};

const ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;
type AspectRatio = (typeof ASPECT_RATIOS)[number];

const NON_IMAGE_NOUNS =
  /\b(mcq|mcqs|quiz|test|exam|video|videos|youtube|short|shorts|reel|reels|flow|veo|prompt|prompts|script|story|stories|code|coding|app|website|site|webpage|page|component|program|function|api|sql|database|javascript|typescript|python|html|css|react|nextjs|java|calculator|plan|schedule|list|ideas|idea|poem|essay|email|letter|resume|joke|comedy|song|lyrics|summary|table|chart|note|notes|game|bot|project|tutorial|guide|explain|difference|how|why|what|when|who|laugh|smile|sense|sure)\b/i;

const EXPLICIT_IMAGE_WORDS =
  /\b(image|images|img|picture|pictures|pic|pics|photo|photos|wallpaper|wallpapers|poster|avatar|portrait|logo|illustration|artwork|sketch|painting|thumbnail|tasveer)\b/i;

const VISUAL_ACTION_START =
  /^(please\s+)?(make|draw|paint|sketch|generate|create|design|show|render|banao|bana\s+do|dikhao)\b/i;

const MCQ_DEFINITIONAL =
  /^(what\s+is|what\s+are|explain|define)\s+(an?\s+)?(mcqs?|quiz|multiple\s+choice)\b|\b(mcqs?|quiz)\s+(kya\s+hota|kya\s+hai|meaning)\b/i;

const NON_QUIZ_TESTS =
  /\b(speed\s+test|internet\s+test|blood\s+test|covid\s+test|pregnancy\s+test|typing\s+test|mic\s+test|sound\s+test|unit\s+test|test\s+(this|my)\s+(code|app|website|api|function|script))\b/i;

type SpeechRecognitionEventLike = {
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript?: string };
  }>;
};

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function isMcqIntent(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (MCQ_DEFINITIONAL.test(trimmed) || NON_QUIZ_TESTS.test(trimmed)) {
    return false;
  }
  if (
    /\b(mcqs?|mcqz|mcq's|quiz|quizzes|multiple\s+choice|mock\s+test|practice\s+test|live\s+test|online\s+test|objective\s+(questions?|test))\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (
    /\b(test\s+(me|on|about|for|from|of)|make\s+(a\s+|an\s+|me\s+a\s+|live\s+)?test|create\s+(a\s+)?test|give\s+(me\s+)?(a\s+)?test|start\s+(a\s+)?test)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (
    /\b(test|sawal|questions?)\s*(banao|bnao|banado|bana\s+do|lo|do|le\s+lo|de\s+do|taiyar\s+karo)\b/i.test(
      trimmed
    ) ||
    /\b(ka|ki|ke)\s+(live\s+|online\s+)?(test|quiz|mcq|mcqs)\b/i.test(
      trimmed
    ) ||
    /^\d{1,2}\s*(sawal|questions?)\b/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}

function isImageIntent(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^(how|what|why|when|who|explain|tell me about|write)\b/i.test(trimmed)) {
    return false;
  }
  if (NON_IMAGE_NOUNS.test(trimmed)) {
    return false;
  }
  if (EXPLICIT_IMAGE_WORDS.test(trimmed)) {
    return true;
  }
  return VISUAL_ACTION_START.test(trimmed);
}

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const maxSide = 1024;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.84));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function renderInlineFormatting(text: string) {
  const segments = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return segments.map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code className="inline-code" key={i}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const blocks = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="message-content">
      {blocks.map((block, index) => {
        if (
          block.startsWith("```") &&
          block.endsWith("```") &&
          block.length >= 6
        ) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf("\n");
          const lang =
            firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : "";
          const code =
            firstNewline >= 0
              ? inner.slice(firstNewline + 1).replace(/\n$/, "")
              : inner;

          return (
            <div className="code-block" key={index}>
              <div className="code-header">
                <span>{lang || "code"}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(code);
                    setCopiedIndex(index);
                    setTimeout(() => setCopiedIndex(null), 1500);
                  }}
                >
                  {copiedIndex === index ? "Copied ✓" : "Copy"}
                </button>
              </div>
              <pre>
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        return (
          <Fragment key={index}>{renderInlineFormatting(block)}</Fragment>
        );
      })}
    </div>
  );
}

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function McqQuizCard({
  quiz,
  onMore,
  disabled,
}: {
  quiz: McqQuiz;
  onMore?: () => void;
  disabled?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [elapsed, setElapsed] = useState(0);
  const total = quiz.questions.length;
  const answeredCount = Object.keys(answers).length;
  const isComplete = total > 0 && answeredCount === total;
  const correctCount = quiz.questions.reduce(
    (acc, q, idx) => (answers[idx] === q.correctIndex ? acc + 1 : acc),
    0
  );
  const labels = ["A", "B", "C", "D"];
  const progressPct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

  useEffect(() => {
    if (answeredCount === 0 || isComplete) return;
    const timer = setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [answeredCount, isComplete]);

  return (
    <div className="mcq-card">
      <div className="mcq-header">
        <div>
          <span className="mcq-tag">LIVE MCQS TEST · {answeredCount}/{total} ANSWERED</span>
          <h3>{quiz.title}</h3>
        </div>
        <div className="mcq-header-badges">
          <div className="mcq-timer">⏱ {formatDuration(elapsed)}</div>
          <div className="mcq-score">
            Score: <strong>{correctCount}</strong> / {total}
          </div>
        </div>
      </div>

      <div className="mcq-progress-track" aria-hidden="true">
        <div
          className="mcq-progress-fill"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="mcq-questions">
        {quiz.questions.map((q, qIdx) => {
          const picked = answers[qIdx];
          const hasPicked = picked !== undefined;
          return (
            <div className="mcq-question-item" key={qIdx}>
              <div className="mcq-q-title">
                <span>Q{qIdx + 1}.</span> {q.question}
              </div>
              <div className="mcq-options">
                {q.options.map((opt, oIdx) => {
                  let cls = "mcq-option";
                  if (hasPicked) {
                    if (oIdx === q.correctIndex) cls += " correct";
                    else if (oIdx === picked) cls += " wrong";
                  }
                  return (
                    <button
                      key={oIdx}
                      type="button"
                      className={cls}
                      disabled={hasPicked}
                      onClick={() =>
                        setAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                      }
                    >
                      <span className="mcq-opt-key">{labels[oIdx] || oIdx + 1}</span>
                      <span className="mcq-opt-text">{opt}</span>
                      {hasPicked && oIdx === q.correctIndex && (
                        <span className="mcq-opt-mark">✓</span>
                      )}
                      {hasPicked && oIdx === picked && oIdx !== q.correctIndex && (
                        <span className="mcq-opt-mark">✕</span>
                      )}
                    </button>
                  );
                })}
              </div>
              {hasPicked && q.explanation && (
                <div className="mcq-explanation">
                  <strong>
                    {picked === q.correctIndex ? "✓ Correct:" : "✕ Explanation:"}
                  </strong>{" "}
                  {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mcq-footer">
        <span>
          {isComplete ? (
            <>
              Final Result: <strong>{correctCount}/{total}</strong> (
              {Math.round((correctCount / total) * 100)}%) in{" "}
              {formatDuration(elapsed)}
            </>
          ) : (
            `Tap any option A–D for instant answer & live score`
          )}
        </span>
        <div className="mcq-footer-actions">
          {answeredCount > 0 && (
            <button
              type="button"
              className="admin-mini-btn"
              onClick={() => {
                setAnswers({});
                setElapsed(0);
              }}
            >
              ↻ Retake
            </button>
          )}
          {onMore && (
            <button
              type="button"
              className="admin-mini-btn"
              disabled={disabled}
              onClick={onMore}
            >
              ＋ 5 More MCQs
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneratedImageCard({
  src,
  alt,
  index,
}: {
  src: string;
  alt: string;
  index: number;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="image-fallback-note">
        Image provider free limit reached right now. Add a free Cloudflare Workers
        AI token in Vercel env vars for unlimited image generation.
      </div>
    );
  }

  return (
    <div className="generated-image-wrap">
      <img
        src={src}
        alt={alt}
        className="generated-image"
        onError={() => setFailed(true)}
      />
      <a
        href={src}
        download={`astrion-image-${index + 1}.png`}
        target="_blank"
        rel="noopener noreferrer"
        className="download-image-btn"
      >
        ↓ Download Image
      </a>
    </div>
  );
}

export default function Home() {
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [register, setRegister] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authMessage, setAuthMessage] = useState("");

  const [chats, setChats] = useState<Chat[]>([]);
  const [currentChat, setCurrentChat] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [mode, setMode] = useState<"auto" | "chat" | "mcqs" | "image">("auto");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("1:1");
  const [loading, setLoading] = useState(false);
  const [loadingKind, setLoadingKind] = useState<"chat" | "mcqs" | "image">(
    "chat"
  );
  const [streaming, setStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [listening, setListening] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const submitFnRef = useRef<(overrideText?: string) => void>(() => {});

  // Load the current authentication session.
  useEffect(() => {
    let mounted = true;

    supabase.auth.getUser().then(({ data }) => {
      if (mounted) setUser(data.user);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (!nextUser) {
        setChats([]);
        setMessages([]);
        setCurrentChat(null);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  // Load the user's cloud conversations.
  const loadChats = useCallback(async () => {
    const { data, error } = await supabase
      .from("conversations")
      .select("id,title,updated_at")
      .order("updated_at", { ascending: false });

    if (error) {
      console.error(error);
      return;
    }

    setChats(data || []);
  }, [supabase]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    supabase
      .from("conversations")
      .select("id,title,updated_at")
      .order("updated_at", { ascending: false })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.error(error);
          return;
        }
        setChats(data || []);
      });

    return () => {
      active = false;
    };
  }, [user, supabase]);

  // Scroll to latest message.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // Register or login.
  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthMessage("");

    try {
      if (register) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;

        if (data.session) {
          setAuthMessage("Account created successfully!");
        } else {
          setAuthMessage(
            "Account created. Check your email to confirm your account, then sign in."
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
      }

      setPassword("");
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "Authentication failed.";
      setAuthMessage(msg);
    } finally {
      setAuthLoading(false);
    }
  }

  // Logout.
  async function logout() {
    await supabase.auth.signOut();
    setChats([]);
    setMessages([]);
    setCurrentChat(null);
    setAttachedImage(null);
  }

  // Start new conversation.
  function newChat() {
    setCurrentChat(null);
    setMessages([]);
    setInput("");
    setAttachedImage(null);
    setSidebarOpen(false);
  }

  // Open saved conversation.
  async function openChat(id: string) {
    const { data, error } = await supabase
      .from("conversations")
      .select("id,messages")
      .eq("id", id)
      .single();

    if (error) {
      alert("Could not load conversation.");
      return;
    }

    setCurrentChat(data.id);
    setMessages(data.messages || []);
    setAttachedImage(null);
    setSidebarOpen(false);
  }

  // Delete conversation.
  async function deleteChat(id: string) {
    if (!confirm("Delete this conversation permanently?")) {
      return;
    }

    const { error } = await supabase
      .from("conversations")
      .delete()
      .eq("id", id);

    if (error) {
      alert(error.message);
      return;
    }

    if (currentChat === id) {
      newChat();
    }

    await loadChats();
  }

  async function handleImagePicked(file?: File | null) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      alert("Please choose an image file.");
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      setAttachedImage(compressed);
      if (mode === "image") {
        setMode("auto");
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not attach image.");
    }
  }

  function updateSidebarOptimistic(savedId: string, title: string) {
    setChats((previous) => {
      const existing = previous.find((c) => c.id === savedId);
      const now = new Date().toISOString();
      if (existing) {
        return [
          { ...existing, updated_at: now },
          ...previous.filter((c) => c.id !== savedId),
        ];
      }
      return [{ id: savedId, title, updated_at: now }, ...previous];
    });
  }

  // Generate an interactive Live MCQs Quiz via /api/mcqs.
  async function generateMcqs(text?: string, imageOverride?: string | null) {
    const topic = (text ?? input).trim();
    const imgToSend = imageOverride !== undefined ? imageOverride : attachedImage;
    if ((!topic && !imgToSend) || loading || !user) return;

    setInput("");
    setAttachedImage(null);
    setMessages((previous) => [
      ...previous,
      {
        role: "user",
        content: topic ? `[MCQs] ${topic}` : "[MCQs] From uploaded image",
        ...(imgToSend ? { image: imgToSend } : {}),
      },
    ]);
    setLoadingKind("mcqs");
    setLoading(true);
    setStreaming(false);

    try {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();

      if (sessionError || !sessionData.session) {
        throw new Error("Your session expired. Please sign in again.");
      }

      const response = await fetch("/api/mcqs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({
          topic,
          chatId: currentChat,
          imageData: imgToSend,
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not create MCQs test.");
      }

      const savedId = result.chatId as string;
      setCurrentChat(savedId);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: result.summary,
          mcqs: result.mcqs,
        },
      ]);
      updateSidebarOptimistic(
        savedId,
        `☑ ${(result.mcqs?.title || topic || "Live MCQs").slice(0, 65)}`
      );
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "MCQs generation failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not create MCQs test: " + msg,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  // Generate an image via /api/image.
  async function generateImage(text?: string) {
    const prompt = (text ?? input).trim();
    if (!prompt || loading || !user) return;

    setInput("");
    setMessages((previous) => [
      ...previous,
      { role: "user", content: `[Image] ${prompt}` },
    ]);
    setLoadingKind("image");
    setLoading(true);
    setStreaming(false);

    try {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();

      if (sessionError || !sessionData.session) {
        throw new Error("Your session expired. Please sign in again.");
      }

      const response = await fetch("/api/image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({
          prompt,
          chatId: currentChat,
          aspectRatio,
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Image generation failed.");
      }

      const savedId = result.chatId as string;
      setCurrentChat(savedId);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: result.caption || `Generated image for: ${prompt}`,
          image: result.image,
        },
      ]);
      updateSidebarOptimistic(savedId, `🎨 ${prompt.slice(0, 65)}`);
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "Image generation failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not generate image: " + msg,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  // Send prompt (and optional uploaded image) to /api/chat and stream response.
  async function sendMessage(text?: string, imageOverride?: string | null) {
    const rawPrompt = (text ?? input).trim();
    const imgToSend = imageOverride !== undefined ? imageOverride : attachedImage;
    if ((!rawPrompt && !imgToSend) || loading || !user) return;

    const displayPrompt =
      rawPrompt || "Analyze this image and explain what is shown clearly.";

    setInput("");
    setAttachedImage(null);
    setMessages((previous) => [
      ...previous,
      {
        role: "user",
        content: displayPrompt,
        ...(imgToSend ? { image: imgToSend } : {}),
      },
    ]);
    setLoadingKind("chat");
    setLoading(true);
    setStreaming(false);

    let hasAssistantBubble = false;

    try {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();

      if (sessionError || !sessionData.session) {
        throw new Error("Your session expired. Please sign in again.");
      }

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({
          message: rawPrompt,
          imageData: imgToSend,
          chatId: currentChat,
        }),
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        throw new Error(errorBody?.error || "AI request failed.");
      }

      if (!response.body) {
        throw new Error("Empty response stream.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;

          const event = JSON.parse(line) as {
            delta?: string;
            done?: boolean;
            chatId?: string;
            error?: string;
          };

          if (event.error) {
            throw new Error(event.error);
          }

          if (event.delta) {
            const deltaText = event.delta;
            if (!hasAssistantBubble) {
              hasAssistantBubble = true;
              setStreaming(true);
              setMessages((previous) => [
                ...previous,
                { role: "assistant", content: deltaText },
              ]);
            } else {
              setMessages((previous) => {
                const updated = [...previous];
                const last = updated[updated.length - 1];
                if (last && last.role === "assistant") {
                  updated[updated.length - 1] = {
                    ...last,
                    content: last.content + deltaText,
                  };
                }
                return updated;
              });
            }
          }

          if (event.done && event.chatId) {
            const savedId = event.chatId;
            setCurrentChat(savedId);
            updateSidebarOptimistic(
              savedId,
              (imgToSend ? `🖼 ${displayPrompt}` : displayPrompt).slice(0, 70)
            );
          }
        }
      }
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "AI request failed.";
      setMessages((previous) => {
        if (hasAssistantBubble) {
          const updated = [...previous];
          const last = updated[updated.length - 1];
          if (last && last.role === "assistant") {
            updated[updated.length - 1] = {
              ...last,
              content:
                (last.content ? last.content + "\n\n" : "") +
                "Sorry, an error occurred: " +
                msg,
            };
          }
          return updated;
        }
        return [
          ...previous,
          {
            role: "assistant",
            content: "Sorry, an error occurred: " + msg,
          },
        ];
      });
    } finally {
      setLoading(false);
      setStreaming(false);
    }
  }

  function handleSubmit(overrideText?: string) {
    const prompt = (overrideText ?? input).trim();
    if ((!prompt && !attachedImage) || loading || !user) return;

    if (mode === "mcqs" || (mode !== "image" && isMcqIntent(prompt))) {
      void generateMcqs(prompt, attachedImage);
      return;
    }

    if (mode === "image") {
      void generateImage(prompt);
      return;
    }

    if (mode === "auto" && !attachedImage && isImageIntent(prompt)) {
      void generateImage(prompt);
      return;
    }

    void sendMessage(prompt, attachedImage);
  }

  useEffect(() => {
    submitFnRef.current = handleSubmit;
  });

  function toggleVoiceInput() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const speechWindow = window as WindowWithSpeech;
    const SpeechRec =
      speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;

    if (!SpeechRec) {
      alert("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = "en-US";
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    let finalTranscript = "";

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          finalTranscript += txt + " ";
        } else {
          interim += txt;
        }
      }
      const combined = (finalTranscript + interim).trim();
      setInput(combined);
      if (finalTranscript.trim()) {
        recognition.stop();
        setListening(false);
        submitFnRef.current(finalTranscript.trim());
      }
    };

    recognition.onerror = () => {
      setListening(false);
    };

    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  // Not signed in: show authentication screen.
  if (!user) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="brand-logo">✦ ASTRION</div>
          <p className="auth-subtitle">Intelligence without limits.</p>
          <h1>{register ? "Create your account" : "Welcome back"}</h1>
          <p className="muted">
            {register
              ? "Join the next generation of AI."
              : "Sign in to your AI workspace."}
          </p>

          <form onSubmit={handleAuth}>
            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              type="password"
              placeholder="Password (minimum 8 characters)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
            />
            <button className="primary-button" disabled={authLoading}>
              {authLoading
                ? "Please wait..."
                : register
                  ? "Create Account"
                  : "Sign In"}
            </button>
          </form>

          {authMessage && <p className="auth-message">{authMessage}</p>}

          <p className="switch-text">
            {register ? "Already have an account?" : "New to ASTRION?"}
            <button
              type="button"
              onClick={() => {
                setRegister(!register);
                setAuthMessage("");
              }}
            >
              {register ? "Sign in" : "Create account"}
            </button>
          </p>
        </div>
      </main>
    );
  }

  // Main application.
  return (
    <main className="app-shell">
      {sidebarOpen && (
        <button
          className="mobile-overlay"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close sidebar"
        />
      )}

      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <span>✦</span> ASTRION
        </div>

        <button className="new-chat" onClick={newChat}>
          ＋ New conversation
        </button>

        <div className="history-label">YOUR CONVERSATIONS</div>

        <div className="chat-list">
          {chats.map((chat) => (
            <div
              className={`chat-row ${
                currentChat === chat.id ? "selected" : ""
              }`}
              key={chat.id}
            >
              <button
                className="chat-title"
                onClick={() => openChat(chat.id)}
              >
                {chat.title}
              </button>
              <button
                className="delete-button"
                onClick={() => deleteChat(chat.id)}
                aria-label="Delete conversation"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="account-area">
          <div className="account-avatar">
            {user.email?.[0]?.toUpperCase() || "A"}
          </div>
          <div className="account-email">{user.email}</div>
          <button onClick={logout} className="logout-button">
            Log out ↗
          </button>
        </div>
      </aside>

      <section className="main-panel">
        <header className="topbar">
          <button
            className="menu-button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open sidebar"
          >
            ☰
          </button>
          <div className="topbar-brand">ASTRION AI</div>
          <div className="status">
            <span />
            Smart AI online
          </div>
        </header>

        {messages.length === 0 ? (
          <section className="welcome">
            <div className="welcome-icon">✦</div>
            <h1>Where should we begin?</h1>
            <p>
              Chat, send photos, take Live MCQs tests, generate images &amp;
              Google Flow video prompts.
            </p>

            <div className="prompt-grid">
              {[
                [
                  "☑",
                  "Live MCQs Test",
                  "Make 5 MCQs on Artificial Intelligence & General Knowledge",
                  "mcqs",
                ],
                [
                  "🎬",
                  "Google Flow Prompt",
                  "Write a viral Sheru Bhai style AI video prompt for Google Flow and Gemini with 4 scenes (9:16 Shorts).",
                  "chat",
                ],
                ["◈", "Make Gojo Art", "make gojo", "image"],
                ["🖼", "Send Image / Notes", "", "upload"],
              ].map(([icon, title, prompt, cardMode]) => (
                <button
                  key={title}
                  onClick={() => {
                    if (cardMode === "upload") {
                      fileInputRef.current?.click();
                    } else if (cardMode === "mcqs") {
                      void generateMcqs(prompt, null);
                    } else if (cardMode === "image") {
                      void generateImage(prompt);
                    } else {
                      void sendMessage(prompt, null);
                    }
                  }}
                  className="prompt-card"
                >
                  <span>{icon}</span>
                  {title}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="messages">
            {messages.map((message, index) => (
              <article
                key={index}
                className={`message ${
                  message.role === "user" ? "user-message" : ""
                }`}
              >
                <div className="message-icon">
                  {message.role === "assistant" ? "✦" : "U"}
                </div>
                <div className="message-body">
                  <strong>
                    {message.role === "assistant" ? "ASTRION AI" : "YOU"}
                  </strong>
                  {message.role === "user" && message.image && (
                    <img
                      src={message.image}
                      alt="Uploaded by user"
                      className="uploaded-chat-image"
                    />
                  )}
                  <FormattedMessage content={message.content} />
                  {message.mcqs && (
                    <McqQuizCard
                      quiz={message.mcqs}
                      disabled={loading}
                      onMore={() =>
                        void generateMcqs(
                          `Create 5 more unique non-repeating MCQs on: ${
                            message.mcqs?.title || "the same topic"
                          }`,
                          null
                        )
                      }
                    />
                  )}
                  {message.role === "assistant" && message.image && (
                    <GeneratedImageCard
                      src={message.image}
                      alt={message.content || "Generated by ASTRION AI"}
                      index={index}
                    />
                  )}
                </div>
              </article>
            ))}

            {loading && !streaming && (
              <div className="thinking">
                <span className="thinking-dot" />
                {loadingKind === "mcqs"
                  ? "ASTRION is building your live MCQs test..."
                  : loadingKind === "image"
                    ? "ASTRION is creating your image..."
                    : "ASTRION is thinking..."}
              </div>
            )}

            <div ref={bottomRef} />
          </section>
        )}

        <div className="composer-area">
          <div className="composer-mode-bar">
            <div className="mode-toggle">
              <button
                type="button"
                className={`mode-pill ${mode === "auto" ? "active" : ""}`}
                onClick={() => setMode("auto")}
                disabled={loading}
              >
                ✦ Auto
              </button>
              <button
                type="button"
                className={`mode-pill ${mode === "chat" ? "active" : ""}`}
                onClick={() => setMode("chat")}
                disabled={loading}
              >
                💬 Chat
              </button>
              <button
                type="button"
                className={`mode-pill ${mode === "mcqs" ? "active" : ""}`}
                onClick={() => setMode("mcqs")}
                disabled={loading}
              >
                ☑ MCQs
              </button>
              <button
                type="button"
                className={`mode-pill ${mode === "image" ? "active" : ""}`}
                onClick={() => setMode("image")}
                disabled={loading}
              >
                ◈ Image
              </button>
              <button
                type="button"
                className="mode-pill"
                onClick={() => {
                  setMode("auto");
                  if (!input.trim()) {
                    setInput(
                      "Write a Google Flow & Gemini AI video prompt (4 scenes, 9:16) for: "
                    );
                  }
                }}
                disabled={loading}
              >
                🎬 Flow Video
              </button>
            </div>

            {(mode === "image" || mode === "auto") && !attachedImage && (
              <div className="ratio-picker">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    className={`ratio-pill ${
                      aspectRatio === ratio ? "active" : ""
                    }`}
                    onClick={() => setAspectRatio(ratio)}
                    disabled={loading}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              void handleImagePicked(file);
              e.target.value = "";
            }}
          />

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
          >
            {attachedImage && (
              <div className="attached-preview">
                <img src={attachedImage} alt="Attached preview" />
                <span>Image attached</span>
                <button
                  type="button"
                  onClick={() => setAttachedImage(null)}
                  aria-label="Remove attached image"
                >
                  ×
                </button>
              </div>
            )}

            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items || []);
                const imgItem = items.find((it) =>
                  it.type.startsWith("image/")
                );
                if (imgItem) {
                  const file = imgItem.getAsFile();
                  if (file) {
                    e.preventDefault();
                    void handleImagePicked(file);
                  }
                }
              }}
              placeholder={
                mode === "mcqs"
                  ? "Enter any topic (e.g. 10 MCQs on Physics, or attach notes photo)..."
                  : mode === "image"
                    ? "Describe any image (e.g. make gojo, cyberpunk lion)..."
                    : mode === "auto"
                      ? "Ask anything, send an image, say 'make mcqs' or 'make gojo'..."
                      : "Message ASTRION AI or paste/attach an image..."
              }
              rows={2}
              maxLength={mode === "image" ? 2000 : 12000}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
            <div className="composer-bottom">
              <div className="composer-left-tools">
                <button
                  type="button"
                  className="attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={loading}
                  title="Send image"
                  aria-label="Attach image"
                >
                  🖼 Send Image
                </button>
                <button
                  type="button"
                  className={`attach-btn ${listening ? "listening" : ""}`}
                  onClick={toggleVoiceInput}
                  disabled={loading}
                  title="Speak prompt or MCQs request"
                  aria-label="Voice input"
                >
                  {listening ? "🎙 Listening..." : "🎙 Speak"}
                </button>
                <span>
                  {mode === "mcqs"
                    ? "Live MCQs mode: instant interactive quiz."
                    : mode === "image"
                      ? "Image mode: describe style, colors, and subject."
                      : "Say or type anything — MCQs, Vision, Images & Google Flow Prompts."}
                </span>
              </div>
              <button
                type="submit"
                className="send-btn"
                disabled={loading || (!input.trim() && !attachedImage)}
                aria-label="Send"
              >
                ↑
              </button>
            </div>
          </form>
          <p className="footer-note">
            ASTRION AI · Chat, Vision, Live MCQs &amp; Google Flow Studio
          </p>
        </div>
      </section>
    </main>
  );
}
