import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isUserVideoPro, VIDEO_MONTHLY_PRICE_USD } from "@/lib/billing";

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

  return { error: null, user: authData.user };
}

export async function GET(request: NextRequest) {
  try {
    const { error, user } = await authenticateUser(request);
    if (error || !user) return error!;

    const status = isUserVideoPro(user);
    return NextResponse.json({
      isVideoPro: status.isPro,
      isAdmin: status.isAdmin,
      expiresAt: status.expiresAt,
      priceMonthly: VIDEO_MONTHLY_PRICE_USD,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      paymentUrl: process.env.NEXT_PUBLIC_VIDEO_PAYMENT_URL || "",
      supportEmail:
        (process.env.ADMIN_EMAILS || "").split(",")[0]?.trim() || "",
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

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "checkout");
    const stripeKey = process.env.STRIPE_SECRET_KEY || "";

    if (action === "checkout") {
      if (!stripeKey) {
        return errorResponse(
          "Online card checkout is not configured yet (add STRIPE_SECRET_KEY or contact admin to activate $10/month Video Pro).",
          503
        );
      }

      const origin =
        request.headers.get("origin") || "https://www.astrion-ai.com";
      const params = new URLSearchParams();
      params.set("mode", "subscription");
      params.set(
        "success_url",
        `${origin}/?checkout_session={CHECKOUT_SESSION_ID}`
      );
      params.set("cancel_url", `${origin}/?video_upgrade=canceled`);
      if (user.email) params.set("customer_email", user.email);
      params.set("metadata[userId]", user.id);
      params.set("metadata[plan]", "video_pro_monthly");

      const priceId = process.env.STRIPE_VIDEO_PRICE_ID || "";
      if (priceId) {
        params.set("line_items[0][price]", priceId);
        params.set("line_items[0][quantity]", "1");
      } else {
        params.set("line_items[0][price_data][currency]", "usd");
        params.set(
          "line_items[0][price_data][unit_amount]",
          String(VIDEO_MONTHLY_PRICE_USD * 100)
        );
        params.set(
          "line_items[0][price_data][recurring][interval]",
          "month"
        );
        params.set(
          "line_items[0][price_data][product_data][name]",
          "ASTRION AI Video Studio Pro"
        );
        params.set(
          "line_items[0][price_data][product_data][description]",
          "Unlimited AI Video Generation, Image Animate & Google Flow Packs ($10/month)"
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
        return errorResponse(
          stripeData.error?.message || "Could not start $10/month checkout.",
          502
        );
      }

      return NextResponse.json({ url: stripeData.url });
    }

    if (action === "verify") {
      const sessionId = String(body.sessionId || "").trim();
      if (!sessionId || !stripeKey) {
        return errorResponse("Invalid checkout session.", 400);
      }

      const stripeRes = await fetch(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(
          sessionId
        )}`,
        {
          headers: { Authorization: `Bearer ${stripeKey}` },
        }
      );
      const session = (await stripeRes.json()) as {
        payment_status?: string;
        metadata?: { userId?: string };
        customer?: string;
        subscription?: string;
      };

      if (
        !stripeRes.ok ||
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

      const supabaseAdmin = createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const expiresAt = new Date(
        Date.now() + 32 * 24 * 60 * 60 * 1000
      ).toISOString();

      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
        user.id,
        {
          app_metadata: {
            ...(user.app_metadata || {}),
            video_plan: "pro",
            video_plan_expires_at: expiresAt,
            stripe_customer_id: session.customer || null,
            stripe_subscription_id: session.subscription || null,
          },
        }
      );

      if (updErr) {
        console.error("Failed to activate Video Pro:", updErr);
        return errorResponse("Could not activate subscription.", 500);
      }

      return NextResponse.json({
        success: true,
        isVideoPro: true,
        expiresAt,
      });
    }

    return errorResponse("Unsupported billing action.", 400);
  } catch (err) {
    console.error("Billing POST error:", err);
    return errorResponse("Billing request failed.", 500);
  }
}

