import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  checkMemoryRateLimit,
  isUserAccountBanned,
} from "@/lib/security";
import {
  DAILY_CLAIM_TOKENS,
  getNextUtcMidnightIso,
  MAX_TOKEN_CAP,
  readTokenStateFromMeta,
  SONG_TOKEN_COST,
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
      auth.user.app_metadata as Record<string, unknown> | undefined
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

    const rl = checkMemoryRateLimit(`tokens-claim:${user.id}`, 6, 60_000);
    if (!rl.allowed) {
      return errorResponse("Please wait a moment before claiming again.", 429);
    }

    const existingMeta = (user.app_metadata || {}) as Record<string, unknown>;
    const current = readTokenStateFromMeta(existingMeta);

    if (!current.canClaim) {
      return NextResponse.json(
        {
          error: "Daily 150 tokens already claimed today. Come back tomorrow!",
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
      dailyAmount: DAILY_CLAIM_TOKENS,
      songCost: SONG_TOKEN_COST,
      canClaim: false,
      lastClaimAt: nowIso,
      nextClaimAt: getNextUtcMidnightIso(),
    });
  } catch (err) {
    console.error("Music tokens POST error:", err);
    return errorResponse("Could not claim daily tokens.", 500);
  }
}
