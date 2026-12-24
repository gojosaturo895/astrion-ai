"use client";

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) fn();
}

export function PwaInstaller() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore SW registration failure in unsupported private contexts
      });
    }

    function handleBeforeInstall(e: Event) {
      e.preventDefault();
      deferredInstallPrompt = e as BeforeInstallPromptEvent;
      notifyListeners();
    }

    function handleAppInstalled() {
      deferredInstallPrompt = null;
      notifyListeners();
    }

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  return null;
}

export function InstallAppButton({ compact = false }: { compact?: boolean }) {
  const [canPrompt, setCanPrompt] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const checkStandalone = () => {
      const nav = window.navigator as Navigator & { standalone?: boolean };
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        nav.standalone === true;
      setInstalled(standalone);
      setCanPrompt(Boolean(deferredInstallPrompt));
    };

    checkStandalone();
    listeners.add(checkStandalone);
    return () => {
      listeners.delete(checkStandalone);
    };
  }, []);

  if (installed) return null;

  async function handleInstall() {
    if (deferredInstallPrompt) {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice.catch(() => null);
      if (choice?.outcome === "accepted") {
        deferredInstallPrompt = null;
        notifyListeners();
      }
      return;
    }
    setShowHint((v) => !v);
  }

  return (
    <div className={compact ? "install-app-inline" : "install-app-wrap"}>
      <button
        type="button"
        className={compact ? "install-app-pill" : "install-app-btn"}
        onClick={() => void handleInstall()}
      >
        📲 {canPrompt ? "Install ASTRION App" : "Get Mobile / Desktop App"}
      </button>
      {showHint && (
        <div className="install-app-hint">
          <strong>Install ASTRION AI App:</strong>
          <span>
            Android Chrome: tap <strong>⋮ Menu → Add to Home screen / Install app</strong>.
            <br />
            iPhone Safari: tap <strong>Share (□↑) → Add to Home Screen</strong>.
            <br />
            Desktop Chrome/Edge: click the <strong>⊕ Install</strong> icon in the address bar.
          </span>
        </div>
      )}
    </div>
  );
}
