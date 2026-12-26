"use client";

import { useState } from "react";
import type {
  SavedWebsiteItem,
  WebsiteFile,
  WebsiteLanguage,
  WebsitePack,
  WebsiteTemplate,
  WebsiteTheme,
} from "@/lib/website-types";
import {
  downloadWebsiteHtml,
  downloadWebsiteProjectZip,
  openWebsiteInNewTab,
} from "@/lib/website-actions";

interface WebsiteStudioProps {
  activePack: WebsitePack | null;
  activeChatId: string | null;
  savedWebsites: SavedWebsiteItem[];
  loading: boolean;
  error: string;
  tokenBalance: number;
  isInfiniteTokens: boolean;
  canClaimDaily: boolean;
  claimingTokens: boolean;
  onClaimDaily: () => void;
  onOpenBuyTokens: () => void;
  onBackToChat: () => void;
  onResetBuilder: () => void;
  onLoadSaved: (item: SavedWebsiteItem) => void;
  onBuildWebsite: (params: {
    prompt: string;
    stack: WebsiteLanguage;
    template: WebsiteTemplate;
    theme: WebsiteTheme;
    currentHtml?: string;
    currentFiles?: WebsiteFile[];
    chatId?: string | null;
  }) => Promise<boolean>;
}

const LANGUAGE_OPTIONS: Array<{ id: WebsiteLanguage; label: string }> = [
  { id: "auto", label: "✨ Auto" },
  { id: "html-css-js", label: "🌐 HTML + CSS + JS" },
  { id: "php", label: "🐘 PHP + MySQL + JS" },
  { id: "react", label: "⚛️ React + TSX + CSS" },
  { id: "python", label: "🐍 Python (Flask) + JS" },
  { id: "nodejs", label: "🟢 Node.js + Express" },
  { id: "single-html", label: "📄 Single-File HTML" },
];

const TEMPLATE_OPTIONS: Array<{ id: WebsiteTemplate; label: string }> = [
  { id: "auto", label: "✨ Auto" },
  { id: "aitool", label: "🤖 AI Tool" },
  { id: "landing", label: "🚀 Landing Page" },
  { id: "ecommerce", label: "🛍 E-Commerce" },
  { id: "portfolio", label: "💼 Portfolio" },
  { id: "saas", label: "⚡ SaaS App" },
  { id: "restaurant", label: "🍽 Restaurant" },
  { id: "dashboard", label: "📊 Dashboard" },
];

const THEME_OPTIONS: Array<{ id: WebsiteTheme; label: string }> = [
  { id: "auto", label: "Auto Theme" },
  { id: "dark-glass", label: "Dark Glass" },
  { id: "clean-light", label: "Clean Light" },
  { id: "neon-cyber", label: "Neon Cyber" },
  { id: "minimal", label: "Minimal" },
];

const STARTER_IDEAS: Array<{
  label: string;
  stack: WebsiteLanguage;
  template: WebsiteTemplate;
  prompt: string;
}> = [
  {
    label: "🤖 AI Prompt & Bio Tool (JS/CSS)",
    stack: "html-css-js",
    template: "aitool",
    prompt:
      "Build an AI Prompt, Caption & Bio Generator Tool with tone/platform selector, instant output cards, copy buttons, favorites, and localStorage history.",
  },
  {
    label: "🐘 PHP Shop & Admin (PHP/MySQL)",
    stack: "php",
    template: "ecommerce",
    prompt:
      "Build a complete PHP + MySQL + CSS + JS E-Commerce Store & Order Manager with product catalog, cart, order checkout API, and database.sql schema.",
  },
  {
    label: "💼 Modern Portfolio (HTML/CSS/JS)",
    stack: "html-css-js",
    template: "portfolio",
    prompt:
      "Build a sleek Developer & AI Designer Portfolio website with interactive project filter tabs, project detail modal, skills bars, and working contact form.",
  },
  {
    label: "🐍 Python AI Notes Tool (Flask)",
    stack: "python",
    template: "aitool",
    prompt:
      "Build a Python Flask AI Study Notes & Flashcard Maker web app with keyword extraction, interactive quiz flip cards, and exportable notes.",
  },
];

export default function WebsiteStudio({
  activePack,
  activeChatId,
  savedWebsites,
  loading,
  error,
  tokenBalance,
  isInfiniteTokens,
  canClaimDaily,
  claimingTokens,
  onClaimDaily,
  onOpenBuyTokens,
  onBackToChat,
  onResetBuilder,
  onLoadSaved,
  onBuildWebsite,
}: WebsiteStudioProps) {
  const [prompt, setPrompt] = useState("");
  const [stack, setStack] = useState<WebsiteLanguage>("html-css-js");
  const [template, setTemplate] = useState<WebsiteTemplate>("auto");
  const [theme, setTheme] = useState<WebsiteTheme>("auto");
  const [editExisting, setEditExisting] = useState(false);
  const [rightTab, setRightTab] = useState<"preview" | "code" | "library">(
    "preview"
  );
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [selectedFilePath, setSelectedFilePath] = useState<string>("");
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const isEditing = Boolean(editExisting && activePack?.html);
  const files: WebsiteFile[] = activePack
    ? activePack.files && activePack.files.length > 0
      ? activePack.files
      : [{ path: "index.html", language: "html", content: activePack.html }]
    : [];
  const activeFile =
    files.find((f) => f.path === selectedFilePath) || files[0] || null;

  async function handleBuild() {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || loading) return;

    const ok = await onBuildWebsite({
      prompt: cleanPrompt,
      stack,
      template,
      theme,
      currentHtml: isEditing ? activePack?.html : undefined,
      currentFiles: isEditing ? activePack?.files : undefined,
      chatId: isEditing ? activeChatId : null,
    });
    if (ok) {
      setPrompt("");
      setEditExisting(true);
      setSelectedFilePath("");
      setRightTab("preview");
    }
  }

  async function handleCopyCode() {
    const textToCopy = activeFile?.content || activePack?.html;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <section className="website-studio-page">
      <div className="website-studio-grid">
        <div className="website-studio-form-card">
          <div className="suno-studio-top">
            <div>
              <span className="mcq-tag">ASTRION WEBSITE &amp; AI TOOL STUDIO</span>
              <h2>Build Any Website or AI Tool</h2>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <div className="suno-cost-chip">
                {isInfiniteTokens ? "∞ Unlimited" : `50 🪙 / Build (${tokenBalance} left)`}
              </div>
              {activePack && (
                <button
                  type="button"
                  className="admin-mini-btn"
                  onClick={() => {
                    onResetBuilder();
                    setEditExisting(false);
                    setSelectedFilePath("");
                    setPrompt("");
                  }}
                >
                  ＋ New
                </button>
              )}
              <button
                type="button"
                className="admin-mini-btn"
                onClick={onBackToChat}
              >
                ← Back to Chat
              </button>
            </div>
          </div>

          {activePack && (
            <div className="suno-mode-toggle">
              <button
                type="button"
                className={`mini-ratio-btn ${!editExisting ? "active" : ""}`}
                onClick={() => setEditExisting(false)}
              >
                ✨ Create New
              </button>
              <button
                type="button"
                className={`mini-ratio-btn ${editExisting ? "active" : ""}`}
                onClick={() => setEditExisting(true)}
              >
                🛠 Edit ({activePack.title.slice(0, 18)})
              </button>
            </div>
          )}

          <label className="suno-field-label">
            {isEditing
              ? "What changes do you want in this project?"
              : "Describe any website or AI tool (English / Roman Urdu)"}
          </label>
          <textarea
            className="suno-studio-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              isEditing
                ? "e.g. Add PHP login & MySQL table, add dark/light toggle, fix layout..."
                : "e.g. Build a restaurant website in PHP + CSS + JS, OR build an AI Resume Generator tool..."
            }
            rows={4}
            maxLength={8000}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void handleBuild();
              }
            }}
          />

          <div className="website-starter-row">
            {STARTER_IDEAS.map((idea) => (
              <button
                key={idea.label}
                type="button"
                className="website-starter-chip"
                onClick={() => {
                  setEditExisting(false);
                  setStack(idea.stack);
                  setTemplate(idea.template);
                  setPrompt(idea.prompt);
                }}
              >
                {idea.label}
              </button>
            ))}
          </div>

          <label className="suno-field-label">Languages &amp; Stack</label>
          <div className="suno-genre-chips">
            {LANGUAGE_OPTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mini-ratio-btn ${stack === item.id ? "active" : ""}`}
                onClick={() => setStack(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label className="suno-field-label">Category / Type</label>
          <div className="suno-genre-chips">
            {TEMPLATE_OPTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mini-ratio-btn ${template === item.id ? "active" : ""}`}
                onClick={() => setTemplate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label className="suno-field-label">Visual Theme</label>
          <div className="suno-genre-chips">
            {THEME_OPTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mini-ratio-btn ${theme === item.id ? "active" : ""}`}
                onClick={() => setTheme(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="suno-studio-error">
              <span>{error}</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {canClaimDaily && (
                  <button
                    type="button"
                    className="token-claim-btn"
                    disabled={claimingTokens}
                    onClick={onClaimDaily}
                  >
                    🎁 Claim 200 Now
                  </button>
                )}
                {!isInfiniteTokens && (
                  <button
                    type="button"
                    className="token-claim-btn"
                    onClick={onOpenBuyTokens}
                  >
                    🪙 Buy Tokens
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            className="suno-create-primary"
            disabled={loading || !prompt.trim()}
            onClick={() => void handleBuild()}
          >
            {loading
              ? isEditing
                ? "⏳ Updating Project..."
                : "⏳ Writing Code & Building Preview..."
              : isInfiniteTokens
                ? isEditing
                  ? "🛠 Update Project · ∞ Unlimited"
                  : "🌐 Build Website / AI Tool · ∞ Unlimited"
                : isEditing
                  ? "🛠 Update Project · 50 Tokens"
                  : "🌐 Build Website / AI Tool · 50 Tokens"}
          </button>
        </div>

        <div className="website-studio-workspace">
          <div className="website-workspace-bar">
            <div className="website-tab-group">
              <button
                type="button"
                className={`mini-ratio-btn ${rightTab === "preview" ? "active" : ""}`}
                onClick={() => setRightTab("preview")}
              >
                👁 Live Preview
              </button>
              <button
                type="button"
                className={`mini-ratio-btn ${rightTab === "code" ? "active" : ""}`}
                onClick={() => setRightTab("code")}
              >
                💻 Code ({files.length} {files.length === 1 ? "file" : "files"})
              </button>
              <button
                type="button"
                className={`mini-ratio-btn ${rightTab === "library" ? "active" : ""}`}
                onClick={() => setRightTab("library")}
              >
                📚 Saved ({savedWebsites.length})
              </button>
            </div>

            {activePack && rightTab !== "library" && (
              <div className="website-tab-group">
                {rightTab === "preview" && (
                  <>
                    <button
                      type="button"
                      className={`mini-ratio-btn ${viewport === "desktop" ? "active" : ""}`}
                      onClick={() => setViewport("desktop")}
                    >
                      🖥 Desktop
                    </button>
                    <button
                      type="button"
                      className={`mini-ratio-btn ${viewport === "mobile" ? "active" : ""}`}
                      onClick={() => setViewport("mobile")}
                    >
                      📱 Mobile
                    </button>
                    <button
                      type="button"
                      className="mini-ratio-btn"
                      onClick={() => setFullscreenOpen(true)}
                    >
                      ⛶ Fullscreen
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="mini-ratio-btn"
                  onClick={() => void handleCopyCode()}
                >
                  {copied
                    ? "✓ Copied"
                    : rightTab === "code" && activeFile
                      ? `📋 Copy ${activeFile.path}`
                      : "📋 Copy"}
                </button>
                {files.length > 1 && (
                  <button
                    type="button"
                    className="mini-ratio-btn"
                    onClick={() =>
                      downloadWebsiteProjectZip(activePack.title, files)
                    }
                  >
                    📦 .ZIP
                  </button>
                )}
                <button
                  type="button"
                  className="mini-ratio-btn"
                  onClick={() =>
                    downloadWebsiteHtml(activePack.title, activePack.html)
                  }
                >
                  ⬇ .HTML
                </button>
                <button
                  type="button"
                  className="mini-ratio-btn"
                  onClick={() => openWebsiteInNewTab(activePack.html)}
                >
                  ↗ Open
                </button>
              </div>
            )}
          </div>

          {rightTab === "library" ? (
            <div className="website-library-list">
              {savedWebsites.length === 0 ? (
                <div className="suno-empty-library">
                  <p>
                    No saved websites yet. Choose your language stack (HTML/CSS/JS,
                    PHP, Python, React, Node.js), describe what you want, and click{" "}
                    <strong>🌐 Build Website / AI Tool</strong>!
                  </p>
                </div>
              ) : (
                savedWebsites.map((item) => (
                  <div key={item.id} className="website-library-item">
                    <div>
                      <span className="mcq-tag">
                        {item.websitePack.isAiTool ? "🤖 AI TOOL" : "🌐 WEBSITE"}
                        {item.websitePack.stack
                          ? ` · ${item.websitePack.stack.toUpperCase()}`
                          : ""}
                      </span>
                      <h4>{item.websitePack.title}</h4>
                      <p>{item.websitePack.summary}</p>
                    </div>
                    <div className="website-tab-group">
                      <button
                        type="button"
                        className="admin-mini-btn"
                        onClick={() => {
                          onLoadSaved(item);
                          if (item.websitePack.stack) {
                            setStack(item.websitePack.stack);
                          }
                          setSelectedFilePath("");
                          setEditExisting(true);
                          setRightTab("preview");
                        }}
                      >
                        👁 Open &amp; Edit
                      </button>
                      {item.websitePack.files &&
                        item.websitePack.files.length > 1 && (
                          <button
                            type="button"
                            className="download-image-btn"
                            onClick={() =>
                              downloadWebsiteProjectZip(
                                item.websitePack.title,
                                item.websitePack.files!
                              )
                            }
                          >
                            📦 .ZIP
                          </button>
                        )}
                      <button
                        type="button"
                        className="download-image-btn"
                        onClick={() =>
                          downloadWebsiteHtml(
                            item.websitePack.title,
                            item.websitePack.html
                          )
                        }
                      >
                        ⬇ .HTML
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : loading && !activePack ? (
            <div className="website-empty-preview">
              <div className="thinking">
                <span className="thinking-dot" />
                Writing {stack.toUpperCase()} project files, styling, and live interactive preview...
              </div>
            </div>
          ) : !activePack ? (
            <div className="website-empty-preview">
              <div className="website-empty-badge">🌐 + 🐘 + ⚛️ + 🐍</div>
              <h3>Create Websites &amp; AI Tools in Any Language</h3>
              <p>
                Pick <strong>HTML + CSS + JS</strong>, <strong>PHP + MySQL</strong>,{" "}
                <strong>React</strong>, <strong>Python (Flask)</strong>, or{" "}
                <strong>Node.js</strong> — test the live interactive preview right
                here and download the complete multi-file `.zip` project.
              </p>
            </div>
          ) : rightTab === "preview" ? (
            <div className={`website-studio-stage ${viewport}`}>
              <iframe
                srcDoc={activePack.html}
                title={activePack.title}
                sandbox="allow-scripts allow-forms allow-modals"
                className="website-iframe"
              />
            </div>
          ) : (
            <div>
              {files.length > 0 && (
                <div className="website-file-tabs">
                  {files.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className={`website-file-tab ${activeFile?.path === file.path ? "active" : ""}`}
                      onClick={() => setSelectedFilePath(file.path)}
                    >
                      <span>{file.path}</span>
                      <span className="website-file-lang">{file.language}</span>
                    </button>
                  ))}
                </div>
              )}
              <pre className="website-code-view studio-code">
                <code>{activeFile?.content || activePack.html}</code>
              </pre>
            </div>
          )}
        </div>
      </div>

      {fullscreenOpen && activePack && (
        <div
          className="website-fullscreen-modal"
          role="dialog"
          aria-modal="true"
          aria-label={activePack.title}
        >
          <div className="website-fullscreen-bar">
            <strong>{activePack.title}</strong>
            <div className="website-tab-group">
              {files.length > 1 && (
                <button
                  type="button"
                  className="mini-ratio-btn"
                  onClick={() =>
                    downloadWebsiteProjectZip(activePack.title, files)
                  }
                >
                  📦 Download .ZIP
                </button>
              )}
              <button
                type="button"
                className="mini-ratio-btn"
                onClick={() =>
                  downloadWebsiteHtml(activePack.title, activePack.html)
                }
              >
                ⬇ Download .HTML
              </button>
              <button
                type="button"
                className="admin-mini-btn"
                onClick={() => setFullscreenOpen(false)}
              >
                ✕ Close
              </button>
            </div>
          </div>
          <iframe
            srcDoc={activePack.html}
            title={`${activePack.title} Fullscreen`}
            sandbox="allow-scripts allow-forms allow-modals"
            className="website-fullscreen-iframe"
          />
        </div>
      )}
    </section>
  );
}
