import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  FREE_TRIAL_DAYS,
  FREE_TRIAL_MS,
  getUserPlanStatus,
  PLUS_MONTHLY_PRICE_USD,
  PLUS_MUSIC_TOKENS,
  PRO_MONTHLY_PRICE_USD,
  PRO_MUSIC_TOKENS,
} from "@/lib/billing";
import { MAX_TOKEN_CAP, readTokenStateFromMeta } from "@/lib/music-tokens";
import {
  checkMemoryRateLimit,
  getTrustedAppOrigin,
  isUserAccountBanned,
  readJsonBodySafe,
  RequestValidationError,
} from "@/lib/security";

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function authenticateUser(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";

  if (!token) {
    return { error: errorResponse("Please sign in first.", 401), user: null };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    return {
      error: errorResponse("Database configuration is missing.", 500),
      user: null,
    };
  }

  const supabase = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) {
    return {
      error: errorResponse("Invalid or expired session.", 401),
      user: null,
    };
  }

  if (isUserAccountBanned(authData.user)) {
    return {
      error: errorResponse("This account has been suspended.", 403),
      user: null,
    };
  }

  return { error: null, user: authData.user };
}

export async function GET(request: NextRequest) {
  try {
    const { error, user } = await authenticateUser(request);
    if (error || !user) return error!;

    const rate = checkMemoryRateLimit(`billing-get:${user.id}`, 30, 60_000);
    if (!rate.allowed) {
      return errorResponse("Too many billing requests. Please wait.", 429);
    }

    const status = getUserPlanStatus(user);
    return NextResponse.json({
      plan: status.plan,
      canVideo: status.canVideo,
      canWebsite: status.canWebsite,
      isVideoPro: status.canVideo,
      isAdmin: status.isAdmin,
      expiresAt: status.expiresAt,
      isTrialActive: status.isTrialActive,
      trialUsed: status.trialUsed,
      trialExpiresAt: status.trialExpiresAt,
      canStartTrial: status.canStartTrial,
      trialDays: FREE_TRIAL_DAYS,
      priceMonthly: PLUS_MONTHLY_PRICE_USD,
      plusPriceMonthly: PLUS_MONTHLY_PRICE_USD,
      proPriceMonthly: PRO_MONTHLY_PRICE_USD,
      plusTokens: PLUS_MUSIC_TOKENS,
      proTokens: PRO_MUSIC_TOKENS,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      paymentUrl: process.env.NEXT_PUBLIC_VIDEO_PAYMENT_URL || "",
      supportEmail: process.env.SUPPORT_EMAIL?.trim() || "",
    });
  } catch (err) {
    console.error("Billing status error:", err);
    return errorResponse("Could not load subscription status.", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { error, user } = await authenticateUser(request);
    if (error || !user) return error!;

    const rate = checkMemoryRateLimit(`billing-post:${user.id}`, 12, 60_000);
    if (!rate.allowed) {
      return errorResponse("Too many billing attempts. Please wait a minute.", 429);
    }

    const body = await readJsonBodySafe(request, 16 * 1024);
    const action = String(body.action || "checkout");

    if (action === "start_trial") {
      const status = getUserPlanStatus(user);
      if (status.plan !== "free") {
        return errorResponse("You already have an active paid plan.", 400);
      }
      if (status.trialUsed) {
        return errorResponse(
          "Your 3-day free trial has already been used. Please upgrade to Plus or Pro.",
          400
        );
      }

      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const serviceKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
      if (!url || !serviceKey) {
        return errorResponse("Server billing configuration is missing.", 500);
      }

      const supabaseAdmin = createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const nowIso = new Date().toISOString();
      const trialExpiresAt = new Date(Date.now() + FREE_TRIAL_MS).toISOString();
      const existingMeta = (user.app_metadata || {}) as Record<string, unknown>;

      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
        user.id,
        {
          app_metadata: {
            ...existingMeta,
            trial_used: true,
            trial_started_at: nowIso,
            trial_expires_at: trialExpiresAt,
          },
        }
      );

      if (updErr) {
        console.error("Failed to start 3-day free trial:", updErr);
        return errorResponse("Could not start free trial.", 500);
      }

      return NextResponse.json({
        success: true,
        plan: "free",
        isTrialActive: true,
        trialUsed: true,
        trialExpiresAt,
        canStartTrial: false,
        canVideo: true,
        canWebsite: true,
        isVideoPro: true,
      });
    }

    const requestedPlan = String(body.plan || "plus").toLowerCase() === "pro" ? "pro" : "plus";
    const stripeKey = process.env.STRIPE_SECRET_KEY || "";

    if (action === "checkout") {
      if (!stripeKey) {
        return errorResponse(
          `Online card checkout is not configured yet (add STRIPE_SECRET_KEY or contact admin to activate ASTRION ${requestedPlan === "pro" ? "Pro" : "Plus"}).`,
          503
        );
      }

      const origin = getTrustedAppOrigin(request);
      const params = new URLSearchParams();
      params.set("mode", "subscription");
      params.set(
        "success_url",
        `${origin}/?checkout_session={CHECKOUT_SESSION_ID}`
      );
      params.set("cancel_url", `${origin}/?video_upgrade=canceled`);
      if (user.email) params.set("customer_email", user.email);
      params.set("metadata[userId]", user.id);
      params.set(
        "metadata[plan]",
        requestedPlan === "pro" ? "astrion_pro_monthly" : "astrion_plus_monthly"
      );

      const priceId =
        requestedPlan === "pro"
          ? process.env.STRIPE_PRO_PRICE_ID || ""
          : process.env.STRIPE_PLUS_PRICE_ID || process.env.STRIPE_VIDEO_PRICE_ID || "";

      if (priceId) {
        params.set("line_items[0][price]", priceId);
        params.set("line_items[0][quantity]", "1");
      } else {
        const unitAmount =
          requestedPlan === "pro"
            ? PRO_MONTHLY_PRICE_USD * 100
            : PLUS_MONTHLY_PRICE_USD * 100;
        params.set("line_items[0][price_data][currency]", "usd");
        params.set("line_items[0][price_data][unit_amount]", String(unitAmount));
        params.set("line_items[0][price_data][recurring][interval]", "month");
        params.set(
          "line_items[0][price_data][product_data][name]",
          requestedPlan === "pro"
            ? "ASTRION AI Pro Plan"
            : "ASTRION AI Plus Plan"
        );
        params.set(
          "line_items[0][price_data][product_data][description]",
          requestedPlan === "pro"
            ? "Create Websites & AI Tools + AI Video Studio + 1000 Music Tokens ($20/month)"
            : "AI Video Making Studio + 500 Music Tokens ($10/month)"
        );
        params.set("line_items[0][quantity]", "1");
      }

      const stripeRes = await fetch(
        "https://api.stripe.com/v1/checkout/sessions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${stripeKey}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        }
      );

      const stripeData = (await stripeRes.json()) as {
        url?: string;
        error?: { message?: string };
      };

      if (!stripeRes.ok || !stripeData.url) {
        console.error("Stripe checkout session error:", stripeData.error?.message);
        return errorResponse("Could not start checkout.", 502);
      }

      return NextResponse.json({ url: stripeData.url });
    }

    if (action === "verify") {
      const sessionId = String(body.sessionId || "").trim();
      if (!sessionId || !/^cs_[a-zA-Z0-9_]{8,128}$/.test(sessionId) || !stripeKey) {
        return errorResponse("Invalid checkout session.", 400);
      }

      const existingMeta = (user.app_metadata || {}) as Record<string, unknown>;
      const redeemedSessions = Array.isArray(existingMeta.redeemed_stripe_sessions)
        ? existingMeta.redeemed_stripe_sessions.filter(
            (id): id is string => typeof id === "string"
          )
        : [];

      if (redeemedSessions.includes(sessionId)) {
        const currentPlan = getUserPlanStatus(user);
        const tokenState = readTokenStateFromMeta(existingMeta, user.email);
        return NextResponse.json({
          success: true,
          alreadyVerified: true,
          plan: currentPlan.plan,
          canVideo: currentPlan.canVideo,
          canWebsite: currentPlan.canWebsite,
          isVideoPro: currentPlan.canVideo,
          expiresAt: currentPlan.expiresAt,
          isTrialActive: currentPlan.isTrialActive,
          trialUsed: currentPlan.trialUsed,
          trialExpiresAt: currentPlan.trialExpiresAt,
          canStartTrial: currentPlan.canStartTrial,
          musicTokens: tokenState.tokens,
        });
      }

      const stripeRes = await fetch(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(
          sessionId
        )}`,
        {
          headers: { Authorization: `Bearer ${stripeKey}` },
          signal: AbortSignal.timeout(12_000),
        }
      );
      const session = (await stripeRes.json()) as {
        status?: string;
        mode?: string;
        payment_status?: string;
        metadata?: { userId?: string; plan?: string };
        customer?: string;
        subscription?: string;
      };

      if (
        !stripeRes.ok ||
        session.status !== "complete" ||
        session.mode !== "subscription" ||
        session.payment_status !== "paid" ||
        session.metadata?.userId !== user.id
      ) {
        return errorResponse("Payment not confirmed yet.", 402);
      }

      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const serviceKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
      if (!url || !serviceKey) {
        return errorResponse("Admin database key is missing.", 500);
      }

      const isProSession = session.metadata?.plan === "astrion_pro_monthly";
      const targetPlan = isProSession ? "pro" : "plus";
      const tokenBonus = isProSession ? PRO_MUSIC_TOKENS : PLUS_MUSIC_TOKENS;

      const curTokensRaw = Number(existingMeta.music_tokens ?? 0);
      const curTokens =
        Number.isFinite(curTokensRaw) && curTokensRaw >= 0
          ? Math.floor(curTokensRaw)
          : 0;
      const nextTokens = Math.min(MAX_TOKEN_CAP, curTokens + tokenBonus);

      const supabaseAdmin = createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const expiresAt = new Date(
        Date.now() + 32 * 24 * 60 * 60 * 1000
      ).toISOString();

      const nextRedeemed = [...redeemedSessions.slice(-19), sessionId];

      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
        user.id,
        {
          app_metadata: {
            ...existingMeta,
            astrion_plan: targetPlan,
            video_plan: "pro",
            video_plan_expires_at: expiresAt,
            music_tokens: nextTokens,
            stripe_customer_id: session.customer || null,
            stripe_subscription_id: session.subscription || null,
            redeemed_stripe_sessions: nextRedeemed,
          },
        }
      );

      if (updErr) {
        console.error("Failed to activate subscription:", updErr);
        return errorResponse("Could not activate subscription.", 500);
      }

      return NextResponse.json({
        success: true,
        plan: targetPlan,
        canVideo: true,
        canWebsite: targetPlan === "pro",
        isVideoPro: true,
        expiresAt,
        isTrialActive: false,
        trialUsed: Boolean(existingMeta.trial_used),
        trialExpiresAt:
          typeof existingMeta.trial_expires_at === "string"
            ? existingMeta.trial_expires_at
            : null,
        canStartTrial: false,
        musicTokens: nextTokens,
      });
    }

    return errorResponse("Unsupported billing action.", 400);
  } catch (err) {
    if (err instanceof RequestValidationError) {
      return errorResponse(err.message, err.status);
    }
    console.error("Billing POST error:", err);
    return errorResponse("Billing request failed.", 500);
  }
}
