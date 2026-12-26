import { createClient } from "@supabase/supabase-js";
import { readTokenStateFromMeta } from "@/lib/music-tokens";

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type TokenChargeResult =
  | {
      ok: true;
      isInfinite: boolean;
      tokensRemaining: number;
      tokensSpent: number;
      previousTokens: number;
      walletMeta: Record<string, unknown>;
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      tokens?: number;
      required?: number;
    };

export async function checkAndDeductTokens(
  userId: string,
  email: string | undefined,
  cost: number,
  actionLabel: string
): Promise<TokenChargeResult> {
  const supabaseAdmin = getAdminClient();
  if (!supabaseAdmin) {
    return {
      ok: false,
      status: 500,
      error: "Token billing service is not configured.",
    };
  }

  const { data: freshUserData, error: freshErr } =
    await supabaseAdmin.auth.admin.getUserById(userId);
  if (freshErr || !freshUserData.user) {
    return {
      ok: false,
      status: 500,
      error: "Could not verify your token balance.",
    };
  }

  const walletMeta = (freshUserData.user.app_metadata || {}) as Record<
    string,
    unknown
  >;
  const walletState = readTokenStateFromMeta(walletMeta, email);

  if (walletState.isInfinite) {
    return {
      ok: true,
      isInfinite: true,
      tokensRemaining: walletState.tokens,
      tokensSpent: 0,
      previousTokens: walletState.tokens,
      walletMeta,
    };
  }

  if (walletState.tokens < cost) {
    return {
      ok: false,
      status: 402,
      code: "INSUFFICIENT_TOKENS",
      tokens: walletState.tokens,
      required: cost,
      error: `You need ${cost} tokens to ${actionLabel} (you have ${walletState.tokens}). Claim your 200 daily tokens or buy a token pack!`,
    };
  }

  const deducted = Math.max(0, walletState.tokens - cost);
  const { error: deductErr } = await supabaseAdmin.auth.admin.updateUserById(
    userId,
    {
      app_metadata: {
        ...walletMeta,
        music_tokens: deducted,
      },
    }
  );

  if (deductErr) {
    console.error("Token deduction failed:", deductErr);
    return {
      ok: false,
      status: 500,
      error: `Could not process ${cost} token charge.`,
    };
  }

  return {
    ok: true,
    isInfinite: false,
    tokensRemaining: deducted,
    tokensSpent: cost,
    previousTokens: walletState.tokens,
    walletMeta,
  };
}

export async function refundTokens(
  userId: string,
  walletMeta: Record<string, unknown>,
  previousTokens: number
): Promise<boolean> {
  const supabaseAdmin = getAdminClient();
  if (!supabaseAdmin) return false;
  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    app_metadata: {
      ...walletMeta,
      music_tokens: previousTokens,
    },
  });
  return !error;
}
