"use client";

import { useState } from "react";
import type { WebsiteFile, WebsitePack } from "@/lib/website-types";
import {
  downloadWebsiteHtml,
  downloadWebsiteProjectZip,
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
  const files: WebsiteFile[] =
    pack.files && pack.files.length > 0
      ? pack.files
      : [{ path: "index.html", language: "html", content: pack.html }];

  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [activeFilePath, setActiveFilePath] = useState<string>(files[0].path);
  const [copied, setCopied] = useState(false);

  const selectedFile =
    files.find((f) => f.path === activeFilePath) || files[0];

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(selectedFile.content);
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
            {pack.stack ? ` · ${pack.stack.toUpperCase()}` : ""}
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
          {files.length > 1 && (
            <button
              type="button"
              className="download-image-btn"
              onClick={() => downloadWebsiteProjectZip(pack.title, files)}
            >
              📦 .ZIP ({files.length})
            </button>
          )}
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
            💻 Code ({files.length} {files.length === 1 ? "file" : "files"})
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
            {copied
              ? "✓ Copied"
              : tab === "code"
                ? `📋 Copy ${selectedFile.path}`
                : "📋 Copy Code"}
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
        <div>
          {files.length > 1 && (
            <div className="website-file-tabs">
              {files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  className={`website-file-tab ${selectedFile.path === file.path ? "active" : ""}`}
                  onClick={() => setActiveFilePath(file.path)}
                >
                  <span>{file.path}</span>
                  <span className="website-file-lang">{file.language}</span>
                </button>
              ))}
            </div>
          )}
          <pre className="website-code-view">
            <code>{selectedFile.content}</code>
          </pre>
        </div>
      )}
    </div>
  );
}
