import Link from "next/link";
import type { Metadata } from "next";
import { AstrionLogo } from "@/components/AstrionLogo";

export const metadata: Metadata = {
  title: "Privacy Policy — ASTRION AI",
  description: "Privacy Policy and Data Safety practices for ASTRION AI.",
};

export default function PrivacyPage() {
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

        <h1>Privacy Policy</h1>
        <p className="legal-updated">Last updated: December 24, 2026</p>

        <section>
          <h2>1. Information We Collect</h2>
          <ul>
            <li>
              <strong>Account Information:</strong> Your email address and
              authentication identifiers (via Supabase Auth) when you create an
              account or sign in.
            </li>
            <li>
              <strong>User Content:</strong> Prompts, chat messages, uploaded
              images/documents, generated websites, MCQs, music lyrics, and
              support complaints you submit in ASTRION AI.
            </li>
            <li>
              <strong>Subscription &amp; Usage State:</strong> Plan status
              (Free, 3-Day Trial, ASTRION Plus, ASTRION Pro), music token
              balance, and rate-limit timestamps. Payment card details are
              processed directly by Stripe and are never stored on our servers.
            </li>
          </ul>
        </section>

        <section>
          <h2>2. How We Use Your Data</h2>
          <ul>
            <li>
              To authenticate your account, save your chat/creation history, and
              enforce plan limits and security protections.
            </li>
            <li>
              To process AI requests using third-party AI inference providers
              (such as Google Gemini, Hugging Face, and Pollinations) strictly
              to generate the responses and media you request.
            </li>
            <li>
              To respond to support inquiries and complaints sent via the app.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Data Security &amp; Retention</h2>
          <p>
            All communications use HTTPS encryption in transit. Conversations and
            media are stored securely in Supabase and retained until you delete
            individual chats or delete your entire account.
          </p>
        </section>

        <section>
          <h2>4. Account &amp; Data Deletion</h2>
          <p>
            You can permanently delete your account, authentication record, and
            all saved conversations at any time from our{" "}
            <Link href="/delete-account" className="legal-link">
              Account Deletion page
            </Link>
            .
          </p>
        </section>

        <section>
          <h2>5. Children&apos;s Privacy</h2>
          <p>
            ASTRION AI is not directed to children under 13, and we do not
            knowingly collect personal data from children under 13.
          </p>
        </section>

        <section>
          <h2>6. Contact Us</h2>
          <p>
            For privacy or data requests, contact{" "}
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
