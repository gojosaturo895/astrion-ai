import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  DAILY_CLAIM_TOKENS,
  MAX_TOKEN_CAP,
  readTokenStateFromMeta,
  SONG_TOKEN_COST,
  TOKEN_PACKS,
  type TokenPackId,
  VIDEO_TOKEN_COST,
  WEBSITE_TOKEN_COST,
} from "@/lib/music-tokens";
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

    const tokenState = readTokenStateFromMeta(
      user.app_metadata as Record<string, unknown> | undefined,
      user.email
    );

    return NextResponse.json({
      tokens: tokenState.tokens,
      isInfinite: tokenState.isInfinite,
      dailyAmount: DAILY_CLAIM_TOKENS,
      videoCost: VIDEO_TOKEN_COST,
      websiteCost: WEBSITE_TOKEN_COST,
      songCost: SONG_TOKEN_COST,
      packs: [TOKEN_PACKS["1000"], TOKEN_PACKS["2000"]],
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      paymentUrl: process.env.NEXT_PUBLIC_VIDEO_PAYMENT_URL || "",
      supportEmail: process.env.SUPPORT_EMAIL?.trim() || "",
    });
  } catch (err) {
    console.error("Billing status error:", err);
    return errorResponse("Could not load token packs.", 500);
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
    const stripeKey = process.env.STRIPE_SECRET_KEY || "";

    if (action === "checkout") {
      const rawPack = String(body.pack || "1000").trim();
      const packId: TokenPackId = rawPack === "2000" ? "2000" : "1000";
      const pack = TOKEN_PACKS[packId];

      if (!stripeKey) {
        return errorResponse(
          `Online card checkout is not configured yet (add STRIPE_SECRET_KEY or contact admin to buy ${pack.title} for $${pack.priceUsd}).`,
          503
        );
      }

      const origin = getTrustedAppOrigin(request);
      const params = new URLSearchParams();
      params.set("mode", "payment");
      params.set(
        "success_url",
        `${origin}/?checkout_session={CHECKOUT_SESSION_ID}`
      );
      params.set("cancel_url", `${origin}/?token_purchase=canceled`);
      if (user.email) params.set("customer_email", user.email);
      params.set("metadata[userId]", user.id);
      params.set("metadata[pack]", pack.id);
      params.set("metadata[tokenAmount]", String(pack.tokens));

      params.set("line_items[0][price_data][currency]", "usd");
      params.set(
        "line_items[0][price_data][unit_amount]",
        String(pack.priceUsd * 100)
      );
      params.set("line_items[0][price_data][product_data][name]", pack.title);
      params.set(
        "line_items[0][price_data][product_data][description]",
        pack.description
      );
      params.set("line_items[0][quantity]", "1");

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
        return errorResponse("Could not start token checkout.", 502);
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
        const tokenState = readTokenStateFromMeta(existingMeta, user.email);
        return NextResponse.json({
          success: true,
          alreadyVerified: true,
          tokens: tokenState.tokens,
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
        metadata?: { userId?: string; pack?: string; tokenAmount?: string };
        customer?: string;
      };

      if (
        !stripeRes.ok ||
        session.status !== "complete" ||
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

      const packId: TokenPackId =
        session.metadata?.pack === "2000" ||
        Number(session.metadata?.tokenAmount) === 2000
          ? "2000"
          : "1000";
      const tokensToAdd = TOKEN_PACKS[packId].tokens;

      const curTokensRaw = Number(existingMeta.music_tokens ?? 0);
      const curTokens =
        Number.isFinite(curTokensRaw) && curTokensRaw >= 0
          ? Math.floor(curTokensRaw)
          : 0;
      const nextTokens = Math.min(MAX_TOKEN_CAP, curTokens + tokensToAdd);

      const supabaseAdmin = createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const nextRedeemed = [...redeemedSessions.slice(-19), sessionId];

      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
        user.id,
        {
          app_metadata: {
            ...existingMeta,
            music_tokens: nextTokens,
            stripe_customer_id: session.customer || null,
            redeemed_stripe_sessions: nextRedeemed,
          },
        }
      );

      if (updErr) {
        console.error("Failed to credit purchased tokens:", updErr);
        return errorResponse("Could not credit tokens.", 500);
      }

      return NextResponse.json({
        success: true,
        tokensAdded: tokensToAdd,
        tokens: nextTokens,
      });
    }

    return errorResponse("Unsupported billing action.", 400);
  } catch (err) {
    if (err instanceof RequestValidationError) {
      return errorResponse(err.message, err.status);
    }
    console.error("Billing POST error:", err);
    return errorResponse("Token purchase request failed.", 500);
  }
}
