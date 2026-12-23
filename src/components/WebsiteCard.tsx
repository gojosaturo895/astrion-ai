"use client";

import { useState } from "react";
import type { WebsitePack } from "@/lib/website-types";
import {
  downloadWebsiteHtml,
  openWebsiteInNewTab,
} from "@/lib/website-actions";

interface WebsiteCardProps {
  pack: WebsitePack;
  disabled?: boolean;
  onOpenInStudio: (pack: WebsitePack) => void;
}

export default function WebsiteCard({
  pack,
  disabled = false,
  onOpenInStudio,
}: WebsiteCardProps) {
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(pack.html);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="website-card">
      <div className="website-card-header">
        <div>
          <span className="mcq-tag">
            {pack.isAiTool ? "🤖 ASTRION AI TOOL" : "🌐 ASTRION WEBSITE"}
          </span>
          <h3>{pack.title}</h3>
          <p className="website-card-summary">{pack.summary}</p>
        </div>
        <div className="website-card-actions">
          <button
            type="button"
            className="admin-mini-btn"
            disabled={disabled}
            onClick={() => onOpenInStudio(pack)}
          >
            🛠 Edit in Studio
          </button>
          <button
            type="button"
            className="download-image-btn"
            onClick={() => downloadWebsiteHtml(pack.title, pack.html)}
          >
            ⬇ .HTML
          </button>
        </div>
      </div>

      <div className="website-card-toolbar">
        <div className="website-tab-group">
          <button
            type="button"
            className={`mini-ratio-btn ${tab === "preview" ? "active" : ""}`}
            onClick={() => setTab("preview")}
          >
            👁 Live Preview
          </button>
          <button
            type="button"
            className={`mini-ratio-btn ${tab === "code" ? "active" : ""}`}
            onClick={() => setTab("code")}
          >
            💻 HTML Code
          </button>
        </div>

        <div className="website-tab-group">
          {tab === "preview" && (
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
            </>
          )}
          <button
            type="button"
            className="mini-ratio-btn"
            onClick={() => void handleCopy()}
          >
            {copied ? "✓ Copied" : "📋 Copy"}
          </button>
          <button
            type="button"
            className="mini-ratio-btn"
            onClick={() => openWebsiteInNewTab(pack.html)}
          >
            ↗ Open
          </button>
        </div>
      </div>

      {tab === "preview" ? (
        <div className={`website-iframe-stage ${viewport}`}>
          <iframe
            srcDoc={pack.html}
            title={pack.title}
            sandbox="allow-scripts allow-forms allow-modals"
            className="website-iframe"
          />
        </div>
      ) : (
        <pre className="website-code-view">
          <code>{pack.html}</code>
        </pre>
      )}
    </div>
  );
}
