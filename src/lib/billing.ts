export const VIDEO_MONTHLY_PRICE_USD = 10;

const FREE_VIDEO_PRO_EMAILS = new Set([
  "mihirrajwansh8@gmail.com",
  "lovenand3@gmail.com",
  "chaudharygull84@gmail.com",
]);

export function isUserVideoPro(user: {
  email?: string;
  app_metadata?: Record<string, unknown>;
}) {
  const adminEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const email = user.email?.toLowerCase() || "";
  if (email && adminEmails.includes(email)) {
    return { isPro: true, isAdmin: true, expiresAt: null as string | null };
  }

  const extraFreeEmails = (process.env.VIDEO_PRO_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (email && (FREE_VIDEO_PRO_EMAILS.has(email) || extraFreeEmails.includes(email))) {
    return { isPro: true, isAdmin: false, expiresAt: null as string | null };
  }

  const meta = user.app_metadata || {};
  const plan = String(meta.video_plan || "").toLowerCase();
  const expiresAt =
    typeof meta.video_plan_expires_at === "string"
      ? meta.video_plan_expires_at
      : null;

  if (plan !== "pro") {
    return { isPro: false, isAdmin: false, expiresAt: null as string | null };
  }

  if (expiresAt) {
    const expiryMs = new Date(expiresAt).getTime();
    if (!Number.isFinite(expiryMs) || expiryMs <= Date.now()) {
      return { isPro: false, isAdmin: false, expiresAt };
    }
  }

  return { isPro: true, isAdmin: false, expiresAt };
}

