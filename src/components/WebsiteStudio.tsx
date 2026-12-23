"use client";

import { useState } from "react";
import type {
  SavedWebsiteItem,
  WebsitePack,
  WebsiteTemplate,
  WebsiteTheme,
} from "@/lib/website-types";
import {
  downloadWebsiteHtml,
  openWebsiteInNewTab,
} from "@/lib/website-actions";

interface WebsiteStudioProps {
  activePack: WebsitePack | null;
  activeChatId: string | null;
  savedWebsites: SavedWebsiteItem[];
  loading: boolean;
  error: string;
  onBackToChat: () => void;
  onResetBuilder: () => void;
  onLoadSaved: (item: SavedWebsiteItem) => void;
  onBuildWebsite: (params: {
    prompt: string;
    template: WebsiteTemplate;
    theme: WebsiteTheme;
    currentHtml?: string;
    chatId?: string | null;
  }) => Promise<boolean>;
}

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
  template: WebsiteTemplate;
  prompt: string;
}> = [
  {
    label: "🤖 AI Prompt & Bio Tool",
    template: "aitool",
    prompt:
      "Build an AI Prompt & Social Bio Generator Tool where users enter their topic, tone, and platform and instantly generate ready-to-copy prompts, bios, and hashtags with history.",
  },
  {
    label: "🛍 Online Store",
    template: "ecommerce",
    prompt:
      "Build a modern sneaker & streetwear e-commerce website with category filters, search, product quick-view modal, and working shopping cart drawer with checkout.",
  },
  {
    label: "💼 Developer Portfolio",
    template: "portfolio",
    prompt:
      "Build a sleek AI developer & designer portfolio website with animated hero, filterable projects, skills section, testimonials, and working contact form.",
  },
  {
    label: "📊 Expense & Study Tool",
    template: "aitool",
    prompt:
      "Build a smart Student Study Planner & Expense Tracker web app with interactive charts, add/delete items, daily goals, and localStorage save.",
  },
];

export default function WebsiteStudio({
  activePack,
  activeChatId,
  savedWebsites,
  loading,
  error,
  onBackToChat,
  onResetBuilder,
  onLoadSaved,
  onBuildWebsite,
}: WebsiteStudioProps) {
  const [prompt, setPrompt] = useState("");
  const [template, setTemplate] = useState<WebsiteTemplate>("auto");
  const [theme, setTheme] = useState<WebsiteTheme>("auto");
  const [editExisting, setEditExisting] = useState(false);
  const [rightTab, setRightTab] = useState<"preview" | "code" | "library">(
    "preview"
  );
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const isEditing = Boolean(editExisting && activePack?.html);

  async function handleBuild() {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || loading) return;

    const ok = await onBuildWebsite({
      prompt: cleanPrompt,
      template,
      theme,
      currentHtml: isEditing ? activePack?.html : undefined,
      chatId: isEditing ? activeChatId : null,
    });
    if (ok) {
      setPrompt("");
      setEditExisting(true);
      setRightTab("preview");
    }
  }

  async function handleCopyCode() {
    if (!activePack?.html) return;
    try {
      await navigator.clipboard.writeText(activePack.html);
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
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {activePack && (
                <button
                  type="button"
                  className="admin-mini-btn"
                  onClick={() => {
                    onResetBuilder();
                    setEditExisting(false);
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
                ✨ Create New Website
              </button>
              <button
                type="button"
                className={`mini-ratio-btn ${editExisting ? "active" : ""}`}
                onClick={() => setEditExisting(true)}
              >
                🛠 Edit Current ({activePack.title.slice(0, 18)})
              </button>
            </div>
          )}

          <label className="suno-field-label">
            {isEditing
              ? "What changes do you want in this website?"
              : "Describe any website or AI tool you want to build (English / Roman Urdu)"}
          </label>
          <textarea
            className="suno-studio-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              isEditing
                ? "e.g. Add a dark/light toggle, change primary color to emerald, add pricing section..."
                : "e.g. Build a modern bakery website with menu & cart, OR build an AI Resume & Cover Letter tool..."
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
                  setTemplate(idea.template);
                  setPrompt(idea.prompt);
                }}
              >
                {idea.label}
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

          {error && <div className="suno-studio-error">{error}</div>}

          <button
            type="button"
            className="suno-create-primary"
            disabled={loading || !prompt.trim()}
            onClick={() => void handleBuild()}
          >
            {loading
              ? isEditing
                ? "⏳ Updating Website..."
                : "⏳ Building Website & AI Tool..."
              : isEditing
                ? "🛠 Update Website"
                : "🌐 Build Website / AI Tool"}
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
                💻 HTML Code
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
                  {copied ? "✓ Copied" : "📋 Copy"}
                </button>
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
                    No saved websites yet. Describe any website or AI tool on
                    the left and click <strong>🌐 Build Website / AI Tool</strong>!
                  </p>
                </div>
              ) : (
                savedWebsites.map((item) => (
                  <div key={item.id} className="website-library-item">
                    <div>
                      <span className="mcq-tag">
                        {item.websitePack.isAiTool ? "🤖 AI TOOL" : "🌐 WEBSITE"}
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
                          setEditExisting(true);
                          setRightTab("preview");
                        }}
                      >
                        👁 Open &amp; Edit
                      </button>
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
                Architecting layout, styles, and interactive JavaScript...
              </div>
            </div>
          ) : !activePack ? (
            <div className="website-empty-preview">
              <div className="website-empty-badge">🌐 + 🤖</div>
              <h3>Create Any Website or AI Tool</h3>
              <p>
                Build landing pages, online stores, portfolios, dashboards, or
                working AI tools with live preview, mobile mode, and 1-click
                HTML download.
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
            <pre className="website-code-view studio-code">
              <code>{activePack.html}</code>
            </pre>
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
