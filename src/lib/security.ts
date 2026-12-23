import dns from "node:dns/promises";
import net from "node:net";
import { NextRequest, NextResponse } from "next/server";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HF_AUTH_SUFFIXES = [".hf.space", ".huggingface.co"];

const DEFAULT_ALLOWED_ORIGINS = [
  "https://www.astrion-ai.com",
  "https://astrion-ai.com",
];

type RateBucket = {
  count: number;
  resetAt: number;
};

const RATE_LIMIT_STORE = new Map<string, RateBucket>();
const MAX_RATE_LIMIT_KEYS = 2500;

export class RequestValidationError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RequestValidationError";
    this.status = status;
  }
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function getClientIp(request: NextRequest): string {
  const candidates = [
    request.headers.get("x-vercel-forwarded-for"),
    request.headers.get("cf-connecting-ip"),
    request.headers.get("x-real-ip"),
    request.headers.get("x-forwarded-for"),
  ];
  for (const raw of candidates) {
    const first = raw?.split(",")[0]?.trim();
    if (first && first.length <= 64) {
      return first;
    }
  }
  return "unknown";
}

/**
 * Bounded sliding-window rate limiter to avoid unbounded heap growth across requests.
 */
export function checkMemoryRateLimit(
  key: string,
  maxHits: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = RATE_LIMIT_STORE.get(key);

  if (!existing || now >= existing.resetAt) {
    if (RATE_LIMIT_STORE.size >= MAX_RATE_LIMIT_KEYS) {
      for (const [k, bucket] of RATE_LIMIT_STORE) {
        if (now >= bucket.resetAt) {
          RATE_LIMIT_STORE.delete(k);
        }
        if (RATE_LIMIT_STORE.size < MAX_RATE_LIMIT_KEYS) break;
      }
      if (RATE_LIMIT_STORE.size >= MAX_RATE_LIMIT_KEYS) {
        const oldestKey = RATE_LIMIT_STORE.keys().next().value;
        if (oldestKey) RATE_LIMIT_STORE.delete(oldestKey);
      }
    }
    RATE_LIMIT_STORE.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxHits) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.resetAt - now) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
  const candidates = [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "",
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
  ];

  for (const item of candidates) {
    if (!item) continue;
    try {
      const parsed = new URL(item.trim());
      if (parsed.protocol === "https:" || process.env.NODE_ENV !== "production") {
        origins.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed env origin
    }
  }

  if (process.env.NODE_ENV !== "production") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
    origins.add("http://localhost:3001");
    origins.add("http://127.0.0.1:3001");
  }

  return origins;
}

export function getTrustedAppOrigin(request: NextRequest): string {
  const allowed = getAllowedOrigins();
  const originHeader = request.headers.get("origin")?.trim().toLowerCase() || "";
  if (originHeader && allowed.has(originHeader)) {
    return originHeader;
  }

  const hostHeader = request.headers.get("host")?.trim().toLowerCase() || "";
  if (hostHeader) {
    const proto =
      hostHeader.startsWith("localhost:") || hostHeader.startsWith("127.0.0.1:")
        ? "http"
        : "https";
    const candidate = `${proto}://${hostHeader}`;
    if (allowed.has(candidate)) {
      return candidate;
    }
  }

  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to canonical domain
    }
  }

  return "https://www.astrion-ai.com";
}

export function isTrustedRequestOrigin(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (fetchSite === "cross-site") {
    return false;
  }

  const allowed = getAllowedOrigins();
  const origin = request.headers.get("origin")?.trim().toLowerCase();
  if (origin) {
    return allowed.has(origin);
  }

  const referer = request.headers.get("referer")?.trim();
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  // Same-origin non-browser clients without Origin/Referer are checked against Sec-Fetch-Site above.
  return true;
}

function normalizeIpv4Tuple(parts: number[]): boolean {
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const clean = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    const parts = clean.split(".").map(Number);
    return parts.length === 4 && normalizeIpv4Tuple(parts);
  }

  if (ipVersion === 6) {
    if (clean === "::" || clean === "::1") return true;
    // Dotted IPv4-mapped / compatible IPv6 (e.g. ::ffff:127.0.0.1)
    const mappedDotted = clean.match(
      /^::(?:ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/
    );
    if (mappedDotted) {
      return isPrivateOrReservedIp(mappedDotted[1]);
    }

    // Hex-encoded ::ffff:7f00:0001
    const mappedHex = clean.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return normalizeIpv4Tuple([
        (hi >> 8) & 0xff,
        hi & 0xff,
        (lo >> 8) & 0xff,
        lo & 0xff,
      ]);
    }

    const firstHextet = parseInt(clean.split(":")[0] || "0", 16);
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-local
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    if (clean.startsWith("2001:db8:") || clean.startsWith("2001:0db8:")) {
      return true;
    }
    return false;
  }

  return true;
}

export function isHostnameMatchingSuffixes(
  hostname: string,
  suffixes: string[]
): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, "");
  return suffixes.some((suffix) => {
    const s = suffix.toLowerCase();
    const bare = s.startsWith(".") ? s.slice(1) : s;
    return lower === bare || lower.endsWith(s.startsWith(".") ? s : `.${s}`);
  });
}

export function isAuthorizedHfHost(rawUrlOrHost: string): boolean {
  try {
    const hostname = rawUrlOrHost.includes("://")
      ? new URL(rawUrlOrHost).hostname
      : rawUrlOrHost;
    return isHostnameMatchingSuffixes(hostname, HF_AUTH_SUFFIXES);
  } catch {
    return false;
  }
}

export async function assertSafePublicUrl(
  rawUrl: string,
  options?: { allowedHostSuffixes?: string[] }
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new RequestValidationError("Invalid remote URL.", 400);
  }

  if (parsed.protocol !== "https:") {
    throw new RequestValidationError("Only HTTPS URLs are allowed.", 400);
  }
  if (parsed.username || parsed.password) {
    throw new RequestValidationError("Credentials in URLs are not allowed.", 400);
  }
  if (parsed.port && parsed.port !== "443") {
    throw new RequestValidationError("Non-standard URL ports are not allowed.", 400);
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host === "metadata.google.internal"
  ) {
    throw new RequestValidationError("Blocked internal host.", 400);
  }

  if (
    options?.allowedHostSuffixes &&
    options.allowedHostSuffixes.length > 0 &&
    !isHostnameMatchingSuffixes(host, options.allowedHostSuffixes)
  ) {
    throw new RequestValidationError("Untrusted remote host.", 400);
  }

  const cleanHost = host.replace(/^\[|\]$/g, "");
  if (net.isIP(cleanHost)) {
    if (isPrivateOrReservedIp(cleanHost)) {
      throw new RequestValidationError("Blocked private or reserved IP.", 400);
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(cleanHost, { all: true, verbatim: true });
  } catch {
    throw new RequestValidationError("Could not resolve remote host.", 400);
  }

  if (!resolved || resolved.length === 0) {
    throw new RequestValidationError("Remote host resolved to no addresses.", 400);
  }

  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new RequestValidationError(
        "Remote host resolved to a restricted network address.",
        400
      );
    }
  }

  return parsed;
}

export async function readResponseBytesLimited(
  res: Response,
  maxBytes: number
): Promise<Buffer> {
  const declaredLen = Number(res.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new RequestValidationError("Remote response exceeds size limit.", 413);
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new RequestValidationError("Remote response exceeds size limit.", 413);
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => null);
        throw new RequestValidationError(
          "Remote response exceeds size limit.",
          413
        );
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks, total);
}

export async function safeFetchRemoteBytes(
  rawUrl: string,
  options: {
    maxBytes: number;
    timeoutMs?: number;
    allowedHostSuffixes?: string[];
    headers?: Record<string, string>;
    authHostSuffixes?: string[];
    maxRedirects?: number;
  }
): Promise<{
  buffer: Buffer;
  contentType: string;
  finalUrl: string;
  status: number;
}> {
  const maxRedirects = options.maxRedirects ?? 2;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await assertSafePublicUrl(currentUrl, {
      allowedHostSuffixes: options.allowedHostSuffixes,
    });

    const outgoingHeaders: Record<string, string> = {
      ...(options.headers || {}),
    };
    if (
      outgoingHeaders.Authorization &&
      options.authHostSuffixes &&
      !isHostnameMatchingSuffixes(safeUrl.hostname, options.authHostSuffixes)
    ) {
      delete outgoingHeaders.Authorization;
    }

    const res = await fetch(safeUrl.toString(), {
      headers:
        Object.keys(outgoingHeaders).length > 0 ? outgoingHeaders : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location || hop === maxRedirects) {
        throw new RequestValidationError("Unsafe or excessive redirect.", 400);
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    if (!res.ok) {
      throw new RequestValidationError(
        `Remote fetch returned HTTP ${res.status}.`,
        502
      );
    }

    const buffer = await readResponseBytesLimited(res, options.maxBytes);
    const contentType = (res.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    return {
      buffer,
      contentType,
      finalUrl: safeUrl.toString(),
      status: res.status,
    };
  }

  throw new RequestValidationError("Too many redirects.", 400);
}

export async function readJsonBodySafe<T = Record<string, unknown>>(
  request: NextRequest,
  maxBytes: number,
  options?: { requireJsonContentType?: boolean }
): Promise<T> {
  if (options?.requireJsonContentType) {
    const ct = (request.headers.get("content-type") || "").toLowerCase();
    if (!ct.includes("application/json")) {
      throw new RequestValidationError(
        "Content-Type must be application/json.",
        415
      );
    }
  }

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new RequestValidationError("Request payload is too large.", 413);
  }

  if (!request.body) {
    return {} as T;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => null);
        throw new RequestValidationError("Request payload is too large.", 413);
      }
      chunks.push(value);
    }
  }

  const text = Buffer.concat(chunks, total).toString("utf8").trim();
  if (!text) return {} as T;

  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new RequestValidationError("Invalid JSON request body.", 400);
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof RequestValidationError) throw err;
    throw new RequestValidationError("Malformed JSON body.", 400);
  }
}

export function stripHeaderControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      out += value[i];
    } else {
      out += " ";
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

export function escapePromptDelimiters(value: string): string {
  return value.replace(/```/g, "` ` `").replace(/"""/g, "\" \" \"");
}

export function isUserAccountBanned(user: {
  banned_until?: string | null;
  app_metadata?: Record<string, unknown>;
}): boolean {
  if (user.app_metadata?.account_blocked === true) return true;
  if (user.banned_until) {
    const until = new Date(user.banned_until).getTime();
    if (Number.isFinite(until) && until > Date.now()) {
      return true;
    }
  }
  return false;
}

export function errorJson(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}
