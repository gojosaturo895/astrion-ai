export const PLUS_MONTHLY_PRICE_USD = 10;
export const PRO_MONTHLY_PRICE_USD = 20;
export const VIDEO_MONTHLY_PRICE_USD = PLUS_MONTHLY_PRICE_USD;
export const PLUS_MUSIC_TOKENS = 500;
export const PRO_MUSIC_TOKENS = 1000;
export const FREE_TRIAL_DAYS = 3;
export const FREE_TRIAL_MS = FREE_TRIAL_DAYS * 24 * 60 * 60 * 1000;

export type AstrionPlan = "free" | "plus" | "pro";

const FREE_VIDEO_PRO_EMAILS = new Set([
  "mihirrajwansh8@gmail.com",
  "lovenand3@gmail.com",
  "chaudharygull84@gmail.com",
]);

function isFutureIso(iso: string | null): boolean {
  if (!iso) return false;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) && ms > Date.now();
}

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
      isTrialActive: false,
      trialUsed: false,
      trialExpiresAt: null as string | null,
      canStartTrial: false,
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
      isTrialActive: false,
      trialUsed: false,
      trialExpiresAt: null as string | null,
      canStartTrial: false,
    };
  }

  const meta = user.app_metadata || {};
  const astrionPlan = String(meta.astrion_plan || "").toLowerCase();
  const legacyVideoPlan = String(meta.video_plan || "").toLowerCase();
  const expiresAt =
    typeof meta.video_plan_expires_at === "string"
      ? meta.video_plan_expires_at
      : null;

  const trialExpiresAt =
    typeof meta.trial_expires_at === "string" ? meta.trial_expires_at : null;
  const trialUsed = Boolean(
    meta.trial_used === true || meta.trial_started_at || trialExpiresAt
  );
  const isTrialActive = isFutureIso(trialExpiresAt);

  const isExpired = (() => {
    if (!expiresAt) return false;
    const expiryMs = new Date(expiresAt).getTime();
    return !Number.isFinite(expiryMs) || expiryMs <= Date.now();
  })();

  if (!isExpired && astrionPlan === "pro") {
    return {
      plan: "pro" as AstrionPlan,
      canVideo: true,
      canWebsite: true,
      isPro: true,
      isAdmin: false,
      expiresAt,
      isTrialActive: false,
      trialUsed,
      trialExpiresAt,
      canStartTrial: false,
    };
  }

  if (!isExpired && (astrionPlan === "plus" || legacyVideoPlan === "pro")) {
    return {
      plan: "plus" as AstrionPlan,
      canVideo: true,
      canWebsite: false,
      isPro: false,
      isAdmin: false,
      expiresAt,
      isTrialActive: false,
      trialUsed,
      trialExpiresAt,
      canStartTrial: false,
    };
  }

  return {
    plan: "free" as AstrionPlan,
    canVideo: isTrialActive,
    canWebsite: isTrialActive,
    isPro: false,
    isAdmin: false,
    expiresAt: isExpired ? expiresAt : null,
    isTrialActive,
    trialUsed,
    trialExpiresAt,
    canStartTrial: !trialUsed,
  };
}

/**
 * Checks whether the user can access AI Video (included in Plus, Pro, or active 3-day free trial).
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
    isTrialActive: status.isTrialActive,
    trialExpiresAt: status.trialExpiresAt,
  };
}
