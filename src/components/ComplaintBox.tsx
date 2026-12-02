"use client";

import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

const CATEGORIES = [
  "Bug / Error",
  "Image / Video Issue",
  "Account / Pro Plan",
  "Feature Request",
  "Other",
] as const;

export default function ComplaintBox({
  supabase,
  userEmail,
}: {
  supabase: SupabaseClient;
  userEmail?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;

      const sendRequest = (token?: string) =>
        fetch("/api/complaint", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            category,
            email: userEmail || email.trim(),
            subject: subject.trim(),
            message: message.trim(),
          }),
        });

      let res = await sendRequest(accessToken);
      if (res.status === 401 && accessToken) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        const fresh = refreshed?.data?.session?.access_token;
        if (fresh) {
          res = await sendRequest(fresh);
        }
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not submit complaint.");
      }

      setSubject("");
      setMessage("");
      setFeedback({
        type: "ok",
        text: data.emailSent
          ? "✓ Your complaint has been sent to our Gmail & support team!"
          : "✓ Your complaint has been submitted to our support inbox!",
      });
    } catch (err: unknown) {
      setFeedback({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "Could not submit complaint right now.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="complaint-wrap">
      {!open ? (
        <button
          type="button"
          className="complaint-trigger"
          onClick={() => {
            setOpen(true);
            setFeedback(null);
          }}
        >
          <span>📩</span>
          <span>Complaint / Report Issue</span>
        </button>
      ) : (
        <div className="complaint-box">
          <div className="complaint-box-header">
            <div className="complaint-box-title">
              <span>📩</span>
              <span>Complaint Box</span>
            </div>
            <button
              type="button"
              className="complaint-close-btn"
              onClick={() => setOpen(false)}
              aria-label="Close complaint box"
            >
              ×
            </button>
          </div>

          <form className="complaint-form" onSubmit={handleSubmit}>
            <div className="complaint-row">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Complaint category"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              {!userEmail && (
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Your email"
                  required
                />
              )}
            </div>

            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Complaint subject (e.g. Video not generating, Login issue)"
              minLength={3}
              maxLength={140}
              required
            />

            <textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Apni complaint ya issue detail mein likhein..."
              minLength={5}
              maxLength={3000}
              required
            />

            {feedback && (
              <div className={`complaint-feedback ${feedback.type}`}>
                {feedback.text}
              </div>
            )}

            <div className="complaint-actions">
              <span className="complaint-sender-note">
                {userEmail ? `From: ${userEmail}` : "Direct to ASTRION Support"}
              </span>
              <button
                type="submit"
                className="complaint-submit-btn"
                disabled={submitting}
              >
                {submitting ? "Sending..." : "Send Complaint"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
