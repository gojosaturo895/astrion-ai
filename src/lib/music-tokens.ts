export const DAILY_CLAIM_TOKENS = 150;
export const SONG_TOKEN_COST = 50;
export const MAX_TOKEN_CAP = 3000;

export function getTodayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(): string {
  const now = new Date();
  const next = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      0,
      0
    )
  );
  return next.toISOString();
}

export function readTokenStateFromMeta(
  meta: Record<string, unknown> | undefined
) {
  const rawTokens = Number(meta?.music_tokens ?? 0);
  const tokens =
    Number.isFinite(rawTokens) && rawTokens >= 0 ? Math.floor(rawTokens) : 0;
  const lastClaimAt =
    typeof meta?.music_tokens_last_claim_at === "string"
      ? meta.music_tokens_last_claim_at
      : null;
  const lastClaimDate = lastClaimAt ? lastClaimAt.slice(0, 10) : "";
  const canClaim = lastClaimDate !== getTodayUtcKey();

  return {
    tokens,
    dailyAmount: DAILY_CLAIM_TOKENS,
    songCost: SONG_TOKEN_COST,
    canClaim,
    lastClaimAt,
    nextClaimAt: canClaim ? null : getNextUtcMidnightIso(),
  };
}
