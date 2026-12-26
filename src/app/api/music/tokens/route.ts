import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  checkMemoryRateLimit,
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  RequestValidationError,
} from "@/lib/security";
import {
  DAILY_CLAIM_TOKENS,
  getNextUtcMidnightIso,
  isAdminEmail,
  MAX_GIFT_AMOUNT,
  MAX_TOKEN_CAP,
  readTokenStateFromMeta,
  SONG_TOKEN_COST,
  VIDEO_TOKEN_COST,
  WEBSITE_TOKEN_COST,
} from "@/lib/music-tokens";

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function getClientsAndUser(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  if (!token) {
    return { error: errorResponse("Please sign in first.", 401) };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

  if (!url || !publishableKey || !serviceKey) {
    return { error: errorResponse("Database configuration is missing.", 500) };
  }

  const supabaseUser = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } =
    await supabaseUser.auth.getUser(token);
  if (authError || !authData.user) {
    return { error: errorResponse("Invalid or expired session.", 401) };
  }
  if (isUserAccountBanned(authData.user)) {
    return { error: errorResponse("This account has been suspended.", 403) };
  }

  const supabaseAdmin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: freshData, error: freshErr } =
    await supabaseAdmin.auth.admin.getUserById(authData.user.id);

  if (freshErr || !freshData.user) {
    return { error: errorResponse("Could not load user wallet.", 500) };
  }

  return {
    error: null,
    user: freshData.user,
    supabaseAdmin,
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getClientsAndUser(request);
    if (auth.error || !auth.user) return auth.error!;

    const rl = checkMemoryRateLimit(`tokens-get:${auth.user.id}`, 60, 60_000);
    if (!rl.allowed) {
      return errorResponse("Too many requests. Please wait.", 429);
    }

    const state = readTokenStateFromMeta(
      auth.user.app_metadata as Record<string, unknown> | undefined,
      auth.user.email
    );
    return NextResponse.json(state);
  } catch (err) {
    console.error("Music tokens GET error:", err);
    return errorResponse("Could not load token balance.", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getClientsAndUser(request);
    if (auth.error || !auth.user || !auth.supabaseAdmin) return auth.error!;
    const { user, supabaseAdmin } = auth;

    const body = await readJsonBodySafe(request, 16 * 1024);
    const action = typeof body.action === "string" ? body.action.trim() : "claim";

    if (action === "gift") {
      const isConfirmed = Boolean(user.email_confirmed_at || user.confirmed_at);
      if (!isConfirmed || !isAdminEmail(user.email)) {
        return errorResponse("Only admins can gift tokens.", 403);
      }

      const giftRl = checkMemoryRateLimit(`tokens-gift:${user.id}`, 30, 60_000);
      if (!giftRl.allowed) {
        return errorResponse("Too many gift actions. Please slow down.", 429);
      }

      const targetEmail =
        typeof body.targetEmail === "string"
          ? body.targetEmail.trim().toLowerCase()
          : "";
      const targetUserId =
        typeof body.targetUserId === "string" ? body.targetUserId.trim() : "";
      const setInfinite =
        typeof body.infinite === "boolean" ? body.infinite : undefined;
      const rawAmount = Number(body.amount ?? 0);
      const amount =
        Number.isFinite(rawAmount) && rawAmount > 0
          ? Math.min(MAX_GIFT_AMOUNT, Math.floor(rawAmount))
          : 0;

      if (setInfinite === undefined && amount <= 0) {
        return errorResponse(
          "Please enter a token gift amount (1 to 100,000) or enable Infinite tokens.",
          400
        );
      }

      let recipient = null;
      if (targetUserId && isValidUuid(targetUserId)) {
        const { data } = await supabaseAdmin.auth.admin.getUserById(targetUserId);
        recipient = data?.user || null;
      } else if (targetEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        for (let page = 1; page <= 5; page += 1) {
          const { data: pageData, error: listErr } =
            await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
          if (listErr || !pageData?.users?.length) break;
          const found = pageData.users.find(
            (u) => u.email?.toLowerCase() === targetEmail
          );
          if (found) {
            recipient = found;
            break;
          }
          if (pageData.users.length < 1000) break;
        }
      } else {
        return errorResponse("Enter a valid recipient email address.", 400);
      }

      if (!recipient) {
        return errorResponse(
          "No registered user found with that email address.",
          404
        );
      }

      const recipientMeta = (recipient.app_metadata || {}) as Record<
        string,
        unknown
      >;
      const prevTokens = Number(recipientMeta.music_tokens ?? 0);
      const safePrev =
        Number.isFinite(prevTokens) && prevTokens >= 0
          ? Math.floor(prevTokens)
          : 0;
      const nextTokens = Math.min(MAX_TOKEN_CAP, safePrev + amount);
      const nextInfinite =
        setInfinite !== undefined
          ? setInfinite
          : recipientMeta.infinite_tokens === true;

      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
        recipient.id,
        {
          app_metadata: {
            ...recipientMeta,
            music_tokens: nextTokens,
            infinite_tokens: nextInfinite,
            last_token_gift_by: user.email,
            last_token_gift_at: new Date().toISOString(),
          },
        }
      );

      if (updErr) {
        console.error("Gift tokens update error:", updErr);
        return errorResponse("Could not gift tokens to user.", 500);
      }

      return NextResponse.json({
        success: true,
        targetUserId: recipient.id,
        targetEmail: recipient.email || targetEmail,
        giftedAmount: amount,
        tokens: nextTokens,
        isInfinite: nextInfinite || isAdminEmail(recipient.email),
      });
    }

    const rl = checkMemoryRateLimit(`tokens-claim:${user.id}`, 6, 60_000);
    if (!rl.allowed) {
      return errorResponse("Please wait a moment before claiming again.", 429);
    }

    const existingMeta = (user.app_metadata || {}) as Record<string, unknown>;
    const current = readTokenStateFromMeta(existingMeta, user.email);

    if (current.isInfinite) {
      return NextResponse.json({
        success: true,
        ...current,
      });
    }

    if (!current.canClaim) {
      return NextResponse.json(
        {
          error: `Daily ${DAILY_CLAIM_TOKENS} tokens already claimed today. Come back tomorrow!`,
          ...current,
        },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const nextTokens = Math.min(
      MAX_TOKEN_CAP,
      current.tokens + DAILY_CLAIM_TOKENS
    );

    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
      user.id,
      {
        app_metadata: {
          ...existingMeta,
          music_tokens: nextTokens,
          music_tokens_last_claim_at: nowIso,
        },
      }
    );

    if (updErr) {
      console.error("Token claim update failed:", updErr);
      return errorResponse("Could not claim daily tokens.", 500);
    }

    return NextResponse.json({
      success: true,
      claimed: DAILY_CLAIM_TOKENS,
      tokens: nextTokens,
      isInfinite: false,
      canGift: current.canGift,
      dailyAmount: DAILY_CLAIM_TOKENS,
      songCost: SONG_TOKEN_COST,
      websiteCost: WEBSITE_TOKEN_COST,
      videoCost: VIDEO_TOKEN_COST,
      canClaim: false,
      lastClaimAt: nowIso,
      nextClaimAt: getNextUtcMidnightIso(),
    });
  } catch (err) {
    if (err instanceof RequestValidationError) {
      return errorResponse(err.message, err.status);
    }
    console.error("Music tokens POST error:", err);
    return errorResponse("Could not process token request.", 500);
  }
}
