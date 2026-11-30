"use client";
/* eslint-disable @next/next/no-img-element */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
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
  /\b(video|videos|youtube|short|shorts|reel|reels|script|story|stories|code|coding|app|website|site|webpage|page|component|program|function|api|sql|database|javascript|typescript|python|html|css|react|nextjs|java|calculator|plan|schedule|list|ideas|idea|poem|essay|email|letter|resume|joke|comedy|song|lyrics|summary|table|chart|note|notes|game|bot|project|tutorial|guide|explain|difference|how|why|what|when|who|laugh|smile|sense|sure)\b/i;

const EXPLICIT_IMAGE_WORDS =
  /\b(image|images|img|picture|pictures|pic|pics|photo|photos|wallpaper|wallpapers|poster|avatar|portrait|logo|illustration|artwork|sketch|painting|thumbnail|tasveer)\b/i;

const VISUAL_ACTION_START =
  /^(please\s+)?(make|draw|paint|sketch|generate|create|design|show|render|banao|bana\s+do|dikhao)\b/i;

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
        if (block.startsWith("```") && block.endsWith("```") && block.length >= 6) {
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
  const [mode, setMode] = useState<"auto" | "chat" | "image">("auto");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("1:1");
  const [loading, setLoading] = useState(false);
  const [loadingKind, setLoadingKind] = useState<"chat" | "image">("chat");
  const [streaming, setStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);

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
  }

  // Start new conversation.
  function newChat() {
    setCurrentChat(null);
    setMessages([]);
    setInput("");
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

      setChats((previous) => {
        const existing = previous.find((c) => c.id === savedId);
        const now = new Date().toISOString();
        if (existing) {
          return [
            { ...existing, updated_at: now },
            ...previous.filter((c) => c.id !== savedId),
          ];
        }
        return [
          {
            id: savedId,
            title: `🎨 ${prompt.slice(0, 65)}`,
            updated_at: now,
          },
          ...previous,
        ];
      });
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

  // Send prompt to the secure server API and stream the response live.
  async function sendMessage(text?: string) {
    const prompt = (text ?? input).trim();
    if (!prompt || loading || !user) return;

    setInput("");
    setMessages((previous) => [
      ...previous,
      { role: "user", content: prompt },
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
          message: prompt,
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
            setChats((previous) => {
              const existing = previous.find((c) => c.id === savedId);
              const now = new Date().toISOString();
              if (existing) {
                return [
                  { ...existing, updated_at: now },
                  ...previous.filter((c) => c.id !== savedId),
                ];
              }
              return [
                { id: savedId, title: prompt.slice(0, 70), updated_at: now },
                ...previous,
              ];
            });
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

  function handleSubmit() {
    const prompt = input.trim();
    if (!prompt || loading || !user) return;
    if (mode === "image" || (mode === "auto" && isImageIntent(prompt))) {
      void generateImage(prompt);
    } else {
      void sendMessage(prompt);
    }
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
            <p>Ask anything, generate images, or create viral video scripts.</p>

            <div className="prompt-grid">
              {[
                [
                  "◈",
                  "Make Gojo art",
                  "make gojo",
                  "image",
                ],
                [
                  "▶",
                  "Viral AI Video",
                  "Make a viral Sheru Bhai style AI YouTube Shorts video script with scene-by-scene AI prompts.",
                  "chat",
                ],
                ["⌘", "Programming", "Teach me JavaScript step by step.", "chat"],
                [
                  "✦",
                  "Explore AI",
                  "Explain how artificial intelligence works.",
                  "chat",
                ],
              ].map(([icon, title, prompt, cardMode]) => (
                <button
                  key={title}
                  onClick={() => {
                    if (cardMode === "image") {
                      void generateImage(prompt);
                    } else {
                      void sendMessage(prompt);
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
                  <FormattedMessage content={message.content} />
                  {message.image && (
                    <div className="generated-image-wrap">
                      <img
                        src={message.image}
                        alt={message.content || "Generated by ASTRION AI"}
                        className="generated-image"
                      />
                      <a
                        href={message.image}
                        download={`astrion-image-${index + 1}.png`}
                        className="download-image-btn"
                      >
                        ↓ Download Image
                      </a>
                    </div>
                  )}
                </div>
              </article>
            ))}

            {loading && !streaming && (
              <div className="thinking">
                <span className="thinking-dot" />
                {loadingKind === "image"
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
                className={`mode-pill ${mode === "image" ? "active" : ""}`}
                onClick={() => setMode("image")}
                disabled={loading}
              >
                ◈ Image
              </button>
            </div>

            {(mode === "image" || mode === "auto") && (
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

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                mode === "image"
                  ? "Describe any image (e.g. make gojo, cyberpunk lion)..."
                  : mode === "auto"
                    ? "Ask anything or say 'make gojo', 'make viral video script'..."
                    : "Message ASTRION AI..."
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
              <span>
                {mode === "image"
                  ? "Image mode: describe style, colors, and subject."
                  : mode === "auto"
                    ? "Smart mode: automatically generates images or answers."
                    : "AI can make mistakes. Verify important information."}
              </span>
              <button
                type="submit"
                disabled={loading || !input.trim()}
                aria-label={
                  mode === "image" ? "Generate image" : "Send message"
                }
              >
                ↑
              </button>
            </div>
          </form>
          <p className="footer-note">ASTRION AI · Smart Assistant &amp; Image Studio</p>
        </div>
      </section>
    </main>
  );
}
