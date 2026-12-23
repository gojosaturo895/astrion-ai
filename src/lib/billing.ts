export const PLUS_MONTHLY_PRICE_USD = 10;
export const PRO_MONTHLY_PRICE_USD = 20;
export const VIDEO_MONTHLY_PRICE_USD = PLUS_MONTHLY_PRICE_USD;
export const PLUS_MUSIC_TOKENS = 500;
export const PRO_MUSIC_TOKENS = 1000;

export type AstrionPlan = "free" | "plus" | "pro";

const FREE_VIDEO_PRO_EMAILS = new Set([
  "mihirrajwansh8@gmail.com",
  "lovenand3@gmail.com",
  "chaudharygull84@gmail.com",
]);

export function getUserPlanStatus(user: {
  email?: string;
  app_metadata?: Record<string, unknown>;
}) {
  const adminEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const email = user.email?.toLowerCase() || "";
  if (email && adminEmails.includes(email)) {
    return {
      plan: "pro" as AstrionPlan,
      canVideo: true,
      canWebsite: true,
      isPro: true,
      isAdmin: true,
      expiresAt: null as string | null,
    };
  }

  const extraFreeEmails = (process.env.VIDEO_PRO_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (email && (FREE_VIDEO_PRO_EMAILS.has(email) || extraFreeEmails.includes(email))) {
    return {
      plan: "pro" as AstrionPlan,
      canVideo: true,
      canWebsite: true,
      isPro: true,
      isAdmin: false,
      expiresAt: null as string | null,
    };
  }

  const meta = user.app_metadata || {};
  const astrionPlan = String(meta.astrion_plan || "").toLowerCase();
  const legacyVideoPlan = String(meta.video_plan || "").toLowerCase();
  const expiresAt =
    typeof meta.video_plan_expires_at === "string"
      ? meta.video_plan_expires_at
      : null;

  const isExpired = (() => {
    if (!expiresAt) return false;
    const expiryMs = new Date(expiresAt).getTime();
    return !Number.isFinite(expiryMs) || expiryMs <= Date.now();
  })();

  if (isExpired) {
    return {
      plan: "free" as AstrionPlan,
      canVideo: false,
      canWebsite: false,
      isPro: false,
      isAdmin: false,
      expiresAt,
    };
  }

  if (astrionPlan === "pro") {
    return {
      plan: "pro" as AstrionPlan,
      canVideo: true,
      canWebsite: true,
      isPro: true,
      isAdmin: false,
      expiresAt,
    };
  }

  if (astrionPlan === "plus" || legacyVideoPlan === "pro") {
    return {
      plan: "plus" as AstrionPlan,
      canVideo: true,
      canWebsite: false,
      isPro: false,
      isAdmin: false,
      expiresAt,
    };
  }

  return {
    plan: "free" as AstrionPlan,
    canVideo: false,
    canWebsite: false,
    isPro: false,
    isAdmin: false,
    expiresAt: null as string | null,
  };
}

/**
 * Checks whether the user can access AI Video (included in both ASTRION Plus and ASTRION Pro).
 */
export function isUserVideoPro(user: {
  email?: string;
  app_metadata?: Record<string, unknown>;
}) {
  const status = getUserPlanStatus(user);
  return {
    isPro: status.canVideo,
    isAdmin: status.isAdmin,
    expiresAt: status.expiresAt,
    plan: status.plan,
    canWebsite: status.canWebsite,
  };
}
