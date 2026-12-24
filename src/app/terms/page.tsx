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
          <h2>2. Plans &amp; 3-Day Free Trial</h2>
          <ul>
            <li>
              <strong>Free Plan:</strong> AI Chat, Image Create/Edit, Live MCQs,
              daily Music Token claims, and a one-time 3-Day Free Trial for AI
              Video &amp; Website Studio.
            </li>
            <li>
              <strong>ASTRION Plus ($5/month):</strong> AI Video Studio (1s–20s)
              and 500 Music Tokens.
            </li>
            <li>
              <strong>ASTRION Pro ($10/month):</strong> Create Websites &amp; AI
              Tools Studio, AI Video Studio, and 1,000 Music Tokens.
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
