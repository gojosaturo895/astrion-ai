import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import crypto from "node:crypto";
import { saveComplaintRecord, type ComplaintRecord } from "@/lib/complaints";
import {
  checkMemoryRateLimit,
  getClientIp,
  isTrustedRequestOrigin,
  isUserAccountBanned,
  readJsonBodySafe,
  RequestValidationError,
  stripHeaderControlChars,
} from "@/lib/security";

export const maxDuration = 30;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getTargetGmail(): string {
  return (
    process.env.COMPLAINT_TO_EMAIL?.trim() ||
    (process.env.ADMIN_EMAILS || "")
      .split(",")
      .map((s) => s.trim())
      .find(Boolean) ||
    "mihirrajwansh8@gmail.com"
  );
}

async function sendViaGmailSmtp(
  record: ComplaintRecord,
  toEmail: string
): Promise<string | null> {
  const pass = (
    process.env.GMAIL_APP_PASSWORD ||
    process.env.SMTP_PASS ||
    ""
  ).replace(/\s+/g, "");
  if (!pass) return null;

  const user = (
    process.env.GMAIL_USER ||
    process.env.SMTP_USER ||
    toEmail
  ).trim();
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || 465);

  const transporter = host
    ? nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      })
    : nodemailer.createTransport({
        service: "gmail",
        auth: { user, pass },
      });

  const subjectLine = `[ASTRION Complaint · ${record.category}] ${record.subject}`;
  const textBody = [
    `New Complaint / Feedback from ASTRION AI`,
    ``,
    `From: ${record.userEmail}`,
    `User ID: ${record.userId || "Guest"}`,
    `Category: ${record.category}`,
    `Subject: ${record.subject}`,
    `Submitted At: ${record.createdAt}`,
    ``,
    `Message:`,
    record.message,
  ].join("\n");

  const htmlBody = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;background:#0f172a;color:#e2e8f0;border-radius:12px;border:1px solid #334155;">
      <h2 style="margin:0 0 12px;color:#c4b5fd;">✦ ASTRION AI — New User Complaint</h2>
      <p style="margin:6px 0;"><strong>From:</strong> ${escapeHtml(record.userEmail)}</p>
      <p style="margin:6px 0;"><strong>Category:</strong> ${escapeHtml(record.category)}</p>
      <p style="margin:6px 0;"><strong>Subject:</strong> ${escapeHtml(record.subject)}</p>
      <p style="margin:6px 0;font-size:12px;color:#94a3b8;"><strong>Time:</strong> ${escapeHtml(record.createdAt)}</p>
      <hr style="border:none;border-top:1px solid #334155;margin:14px 0;" />
      <div style="white-space:pre-wrap;line-height:1.6;background:#1e293b;padding:14px;border-radius:8px;color:#f8fafc;">${escapeHtml(record.message)}</div>
    </div>
  `;

  await transporter.sendMail({
    from: `"ASTRION AI Support" <${user}>`,
    to: toEmail,
    replyTo: record.userEmail,
    subject: subjectLine,
    text: textBody,
    html: htmlBody,
  });

  return "gmail-smtp";
}

async function sendViaResend(
  record: ComplaintRecord,
  toEmail: string
): Promise<string | null> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;

  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || "ASTRION AI <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [toEmail],
      reply_to: record.userEmail,
      subject: `[ASTRION Complaint · ${record.category}] ${record.subject}`,
      text: `From: ${record.userEmail}\nCategory: ${record.category}\nSubject: ${record.subject}\nTime: ${record.createdAt}\n\n${record.message}`,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || `Resend returned HTTP ${res.status}`);
  }
  return "resend";
}

async function sendViaWeb3Forms(
  record: ComplaintRecord
): Promise<string | null> {
  const accessKey = process.env.WEB3FORMS_ACCESS_KEY?.trim();
  if (!accessKey) return null;

  const res = await fetch("https://api.web3forms.com/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      access_key: accessKey,
      subject: `[ASTRION Complaint · ${record.category}] ${record.subject}`,
      from_name: "ASTRION AI Complaint Box",
      email: record.userEmail,
      message: `Category: ${record.category}\nUser ID: ${record.userId || "Guest"}\nTime: ${record.createdAt}\n\n${record.message}`,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || `Web3Forms returned HTTP ${res.status}`);
  }
  return "web3forms";
}

async function deliverComplaintToGmail(record: ComplaintRecord) {
  const toEmail = getTargetGmail();
  const attempts = [
    () => sendViaGmailSmtp(record, toEmail),
    () => sendViaResend(record, toEmail),
    () => sendViaWeb3Forms(record),
  ];

  for (const attempt of attempts) {
    try {
      const provider = await attempt();
      if (provider) {
        return { emailSent: true, emailProvider: provider };
      }
    } catch (err) {
      console.warn("Complaint email provider failed:", err);
    }
  }

  return { emailSent: false, emailProvider: null };
}

export async function POST(request: NextRequest) {
  try {
    if (!isTrustedRequestOrigin(request)) {
      return errorResponse("Untrusted request origin.", 403);
    }

    const clientIp = getClientIp(request);
    const ipBurst = checkMemoryRateLimit(`complaint-ip:${clientIp}`, 4, 5 * 60_000);
    if (!ipBurst.allowed) {
      return errorResponse(
        "Too many complaints sent recently. Please wait a few minutes.",
        429
      );
    }

    const body = await readJsonBodySafe(request, 32 * 1024, {
      requireJsonContentType: true,
    });
    const category =
      stripHeaderControlChars(String(body.category || "General")).slice(0, 40) ||
      "General";
    const subject = stripHeaderControlChars(String(body.subject || ""));
    const message = String(body.message || "").trim();
    const rawContactEmail = stripHeaderControlChars(
      String(body.email || "")
    ).toLowerCase();

    if (!subject || subject.length < 3 || subject.length > 140) {
      return errorResponse("Subject must be 3–140 characters.", 400);
    }
    if (!message || message.length < 5 || message.length > 3000) {
      return errorResponse("Complaint message must be 5–3000 characters.", 400);
    }

    let userId: string | null = null;
    let userEmail = rawContactEmail;

    const authorization = request.headers.get("authorization");
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (token && url && publishableKey) {
      const supabase = createClient(url, publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data } = await supabase.auth.getUser(token);
      if (data?.user) {
        if (isUserAccountBanned(data.user)) {
          return errorResponse("This account has been suspended.", 403);
        }
        userId = data.user.id;
        userEmail = stripHeaderControlChars(
          data.user.email?.toLowerCase() || rawContactEmail
        );
      }
    }

    if (!userEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)) {
      return errorResponse("Please enter a valid email address.", 400);
    }

    const cooldown = checkMemoryRateLimit(
      `complaint-cool:${userId || clientIp || userEmail}`,
      1,
      10_000
    );
    if (!cooldown.allowed) {
      return errorResponse(
        "Please wait a few seconds before sending another complaint.",
        429
      );
    }

    const record: ComplaintRecord = {
      id: crypto.randomUUID().slice(0, 8),
      userId,
      userEmail,
      category,
      subject,
      message,
      createdAt: new Date().toISOString(),
      emailSent: false,
      emailProvider: null,
      status: "new",
    };

    const emailResult = await deliverComplaintToGmail(record);
    record.emailSent = emailResult.emailSent;
    record.emailProvider = emailResult.emailProvider;

    const saved = await saveComplaintRecord(record);

    if (!saved && !record.emailSent) {
      return errorResponse(
        "Could not send complaint right now. Please try again shortly.",
        500
      );
    }

    return NextResponse.json({
      success: true,
      id: record.id,
      emailSent: record.emailSent,
      saved,
    });
  } catch (err) {
    if (err instanceof RequestValidationError) {
      return errorResponse(err.message, err.status);
    }
    console.error("Complaint submission error:", err);
    return errorResponse("Failed to submit complaint.", 500);
  }
}
