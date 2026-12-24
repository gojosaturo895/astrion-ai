"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { AstrionLogo } from "@/components/AstrionLogo";

export default function DeleteAccountPage() {
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [confirmText, setConfirmText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      setUser(data.user ?? null);
      setChecking(false);
    });
    return () => {
      active = false;
    };
  }, [supabase]);

  async function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!user || loading) return;
    setError("");
    setLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) {
        throw new Error("Please sign in again before deleting your account.");
      }
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ confirmation: confirmText.trim() }),
      });
      const result = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(result.error || "Could not delete account.");
      }
      await supabase.auth.signOut();
      setUser(null);
      setDeleted(true);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Could not delete account."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="legal-page">
      <div className="legal-card">
        <div className="legal-header">
          <Link href="/" className="legal-brand">
            <AstrionLogo size={28} />
            <span>ASTRION AI</span>
          </Link>
          <Link href="/" className="admin-mini-btn">
            ← Back to App
          </Link>
        </div>

        <h1>Delete Account &amp; Data</h1>
        <p className="legal-updated">
          Permanently remove your ASTRION AI account, saved chats, and
          generated creations.
        </p>

        {deleted ? (
          <div className="trial-banner-box">
            <div>
              <strong>Your account has been permanently deleted.</strong>
              <p>
                All saved conversations and your authentication record have been
                removed.
              </p>
            </div>
            <Link href="/" className="admin-mini-btn">
              Return Home
            </Link>
          </div>
        ) : checking ? (
          <p className="muted">Checking account session...</p>
        ) : !user ? (
          <section>
            <p>
              To delete your account instantly online, please{" "}
              <Link href="/" className="legal-link">
                sign in to ASTRION AI
              </Link>{" "}
              first, then return to this page.
            </p>
            <p>
              Alternatively, email your registered account address to{" "}
              <a href="mailto:mihirrajwansh8@gmail.com" className="legal-link">
                mihirrajwansh8@gmail.com
              </a>{" "}
              with the subject <strong>Delete My ASTRION AI Account</strong> and
              we will remove your account and data within 48 hours.
            </p>
          </section>
        ) : (
          <form onSubmit={handleDelete} className="delete-account-form">
            <p>
              Signed in as: <strong>{user.email}</strong>
            </p>
            <p className="muted">
              This action cannot be undone. Type <strong>DELETE</strong> below
              to permanently remove your account and all saved conversations.
            </p>
            <input
              type="text"
              placeholder='Type "DELETE" to confirm'
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              required
            />
            {error && <p className="pro-modal-error">{error}</p>}
            <button
              type="submit"
              className="delete-account-btn"
              disabled={loading || confirmText.trim().toUpperCase() !== "DELETE"}
            >
              {loading ? "Deleting Account..." : "Permanently Delete My Account"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
