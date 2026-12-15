import { createClient } from "@supabase/supabase-js";

const BUCKET = "astrion-media";
let bucketChecked = false;

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) return null;
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function extForMime(mimeType: string, fallback: string) {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("mp4")) return "mp4";
  if (lower.includes("webm")) return "webm";
  if (lower.includes("wav")) return "wav";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  return fallback;
}

const ALLOWED_STORAGE_MIME_PREFIXES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/webm",
];

/**
 * Uploads a data URL or binary Buffer to the public `astrion-media` Supabase Storage
 * bucket so Postgres `conversations.messages` stays small (< 5 KB) and never hits 57014 timeouts.
 * Falls back to the original string cleanly if storage upload fails.
 */
export async function persistDataUrlToStorage(
  dataUrlOrUrl: string,
  userId: string,
  folder: "images" | "videos" | "audio"
): Promise<string> {
  if (!dataUrlOrUrl || !dataUrlOrUrl.startsWith("data:")) {
    return dataUrlOrUrl;
  }

  const admin = getAdminClient();
  if (!admin) return dataUrlOrUrl;

  const match = dataUrlOrUrl.match(/^data:([^,;]+)(?:;[^,]+)*;base64,(.+)$/);
  if (!match) return dataUrlOrUrl;

  const mimeType = match[1].trim().toLowerCase();
  // Never host SVG or HTML files in public storage (prevents Stored SVG XSS).
  if (
    mimeType.includes("svg") ||
    !ALLOWED_STORAGE_MIME_PREFIXES.some((prefix) => mimeType === prefix)
  ) {
    throw new Error("Unsupported media MIME type for storage upload.");
  }
  const base64Body = match[2];
  if (base64Body.length > 35_000_000) {
    throw new Error("Media file exceeds upload limit.");
  }
  const buffer = Buffer.from(base64Body, "base64");
  if (buffer.length === 0 || buffer.length > 25 * 1024 * 1024) {
    return dataUrlOrUrl;
  }

  try {
    if (!bucketChecked) {
      await admin.storage
        .createBucket(BUCKET, {
          public: true,
          fileSizeLimit: 25 * 1024 * 1024,
        })
        .catch(() => null);
      bucketChecked = true;
    }

    const fallbackExt =
      folder === "images" ? "png" : folder === "videos" ? "mp4" : "wav";
    const ext = extForMime(mimeType, fallbackExt);
    const objectPath = `${userId}/${folder}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 9)}.${ext}`;

    const { error } = await admin.storage.from(BUCKET).upload(objectPath, buffer, {
      contentType: mimeType,
      cacheControl: "31536000",
      upsert: false,
    });

    if (error) {
      console.warn("Storage upload fallback:", error.message);
      return dataUrlOrUrl;
    }

    const { data } = admin.storage.from(BUCKET).getPublicUrl(objectPath);
    return data.publicUrl || dataUrlOrUrl;
  } catch (err) {
    console.warn("Storage upload error:", err);
    return dataUrlOrUrl;
  }
}
