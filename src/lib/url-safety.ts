export function sanitizeClientUrl(
  rawUrl: string | null | undefined,
  options?: { allowSvgDataUrl?: boolean; allowBlob?: boolean }
): string {
  if (!rawUrl || typeof rawUrl !== "string") return "#";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "#";

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:text/html") ||
    lower.startsWith("data:application/xhtml")
  ) {
    return "#";
  }

  if (lower.startsWith("blob:")) {
    return options?.allowBlob === false ? "#" : trimmed;
  }

  if (lower.startsWith("data:")) {
    if (
      /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(
        trimmed
      ) ||
      /^data:video\/(?:mp4|webm|quicktime);base64,[A-Za-z0-9+/=]+$/i.test(
        trimmed
      ) ||
      /^data:audio\/(?:wav|mpeg|mp3|ogg|webm);base64,[A-Za-z0-9+/=]+$/i.test(
        trimmed
      )
    ) {
      return trimmed;
    }
    if (
      options?.allowSvgDataUrl &&
      /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
    ) {
      return trimmed;
    }
    return "#";
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.toString();
    }
  } catch {
    return "#";
  }

  return "#";
}

export function isSafeCheckoutUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "checkout.stripe.com" || host.endsWith(".stripe.com")) {
      return true;
    }
    const configured = process.env.NEXT_PUBLIC_VIDEO_PAYMENT_URL?.trim();
    if (configured) {
      const allowedOrigin = new URL(configured).origin.toLowerCase();
      if (parsed.origin.toLowerCase() === allowedOrigin) return true;
    }
  } catch {
    return false;
  }
  return false;
}
