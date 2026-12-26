import Link from "next/link";
import type { Metadata } from "next";
import { AstrionLogo } from "@/components/AstrionLogo";

export const metadata: Metadata = {
  title: "Terms of Service — ASTRION AI",
  description: "Terms of Service and subscription rules for ASTRION AI.",
};

export default function TermsPage() {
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

        <h1>Terms of Service</h1>
        <p className="legal-updated">Last updated: December 24, 2026</p>

        <section>
          <h2>1. Using ASTRION AI</h2>
          <p>
            By accessing ASTRION AI, you agree to use the service lawfully and
            responsibly. You must not attempt to bypass rate limits, generate
            harmful or illegal content, create phishing pages, or abuse
            automated endpoints.
          </p>
        </section>

        <section>
          <h2>2. Tokens &amp; Token Packs</h2>
          <ul>
            <li>
              <strong>Free Daily Tokens:</strong> Claim 200 free tokens every
              day. AI Chat, Image Create/Edit, and Live MCQs are included for
              signed-in users.
            </li>
            <li>
              <strong>Token Usage:</strong> AI Video Creation uses 20 tokens per
              video; Website &amp; AI Tool Studio uses 50 tokens per build or
              edit; Music Studio uses 50 tokens per song.
            </li>
            <li>
              <strong>Token Packs:</strong> Purchase 1,000 Tokens for $5 or
              2,000 Tokens for $10 (one-time token packs, no recurring
              subscription).
            </li>
          </ul>
        </section>

        <section>
          <h2>3. AI-Generated Output</h2>
          <p>
            AI responses, generated websites, quizzes, music, images, and videos
            may occasionally contain inaccuracies. You are responsible for
            reviewing generated code and content before publishing or relying on
            it.
          </p>
        </section>

        <section>
          <h2>4. Termination</h2>
          <p>
            Accounts that violate abuse or security policies may be suspended.
            You may delete your own account at any time via{" "}
            <Link href="/delete-account" className="legal-link">
              /delete-account
            </Link>
            .
          </p>
        </section>

        <section>
          <h2>5. Contact</h2>
          <p>
            Questions or refund/billing support:{" "}
            <a href="mailto:mihirrajwansh8@gmail.com" className="legal-link">
              mihirrajwansh8@gmail.com
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
