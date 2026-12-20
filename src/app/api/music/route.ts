import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI } from "@google/genai";
import { persistDataUrlToStorage } from "@/lib/media-storage";
import { readTokenStateFromMeta, SONG_TOKEN_COST } from "@/lib/music-tokens";
import {
  checkMemoryRateLimit,
  escapePromptDelimiters,
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  readResponseBytesLimited,
  RequestValidationError,
  safeFetchRemoteBytes,
} from "@/lib/security";

export const maxDuration = 300;

type MusicPack = {
  title: string;
  genre: string;
  mood: string;
  bpm: number;
  language: string;
  styleTags: string;
  instrumental: boolean;
  duration: number;
  lyrics: string;
  lrc?: string;
  coverPrompt: string;
  coverImage?: string;
  provider?: string;
};

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
  audio?: string;
  musicPack?: MusicPack;
};

const ALLOWED_MUSIC_REMOTE_HOSTS = [
  ".hf.space",
  ".huggingface.co",
  ".pollinations.ai",
  ".supabase.co",
];

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function detectMusicLanguage(prompt: string, customLyrics: string): string {
  const sample = `${prompt} ${customLyrics}`.trim();
  if (/[\u0900-\u097F]/.test(sample)) return "Hindi";
  if (/[\u0600-\u06FF]/.test(sample)) return "Urdu";
  if (
    /\b(dil|ishq|pyar|pyaar|yaar|zindagi|raat|barsaat|barish|khwab|duniya|mera|meri|tera|teri|tum|hum|mohabbat|tanhai|junoon|chand|sitare|sapna|gaana|bnao|kardo|karo|bhai|desi|punjabi|dhol)\b/i.test(
      sample
    )
  ) {
    return "Roman Urdu / Hindi";
  }
  return "English";
}

function parseJsonObjectLoose(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first === -1 || last <= first) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(first, last + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function buildLrcFromLyrics(lyrics: string, totalDurationSec: number): string {
  const lines = lyrics
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\[.*\]$/.test(line));
  if (lines.length === 0) return "[00:00.00]Instrumental groove";

  const step = Math.max(2.2, (Math.max(20, totalDurationSec) - 4) / lines.length);
  return lines
    .slice(0, 24)
    .map((line, idx) => {
      const secTotal = Math.min(totalDurationSec - 1, Math.round((idx * step + 2) * 100) / 100);
      const mins = Math.floor(secTotal / 60);
      const secs = (secTotal % 60).toFixed(2).padStart(5, "0");
      return `[${String(mins).padStart(2, "0")}:${secs}]${line}`;
    })
    .join("\n");
}

function buildDeterministicPack(
  prompt: string,
  styleInput: string,
  customLyrics: string,
  instrumental: boolean,
  duration: number
): MusicPack {
  const lang = detectMusicLanguage(prompt, customLyrics);
  const genreMatch = styleInput ||
    prompt.match(
      /\b(lofi|lo-fi|hip[\s-]?hop|rap|trap|pop|rock|edm|synthwave|phonk|jazz|acoustic|bollywood|desi|punjabi|sufi|ghazal|qawali|qawwali|classical|cinematic|sad|romantic|drill)\b/i
    )?.[1] ||
    (lang.includes("Urdu") ? "Desi Pop & Lo-Fi" : "Modern Pop / Electronic");

  const mood = /\b(sad|broken|alone|rain|cry|tanhai|udaas|dard)\b/i.test(prompt)
    ? "Emotional · Melancholic"
    : /\b(hype|party|club|gym|workout|rap|phonk|trap|drill|fire|banger)\b/i.test(
          prompt
        )
      ? "Energetic · High-Voltage"
      : /\b(calm|chill|relax|sleep|study|lofi|peace)\b/i.test(prompt)
        ? "Chill · Dreamy"
        : "Vibrant · Anthemic";

  const bpm = /hype|party|trap|drill|phonk|edm|rap/i.test(mood + styleInput)
    ? 128
    : /chill|lofi|sad|emotional/i.test(mood + styleInput)
      ? 86
      : 112;

  const cleanTopic =
    prompt
      .replace(
        /^(?:please\s+)?(?:make|create|write|generate|compose|bna|bnao|bana|likho)\s+(?:me\s+)?(?:a\s+|an\s+|ek\s+)?(?:this\s+)?(?:song|music|lyrics|gaana|gana|track)\s*(?:about|on|for|ki|ka|ke)?\s*/i,
        ""
      )
      .trim() || "Midnight Lights";

  const title = cleanTopic.slice(0, 48).replace(/[.!?]+$/, "") || "Astrion Anthem";
  const styleTags = [
    genreMatch,
    mood.replace(" · ", ", "),
    `${bpm} BPM`,
    instrumental ? "Instrumental Only, Rich Arrangement" : `${lang} Lead Vocals, Crisp Mix`,
  ]
    .filter(Boolean)
    .join(", ");

  const lyrics = instrumental
    ? "[Instrumental Intro]\n[Main Groove & Atmospheric Synths]\n[Melodic Drop & Percussion]\n[Outro Fade]"
    : customLyrics ||
      (lang.includes("Urdu")
        ? `[Intro]\n(Soft synth & warm bass groove)\n\n[Verse 1]\n${title} ki raaton mein roshni si chha gayi\nDil ki har dhadkan nayi dhoon bana gayi\nKhwabon ke safar mein rukna nahi hai aaj\nAasman se ooncha udna hai apna raaj\n\n[Chorus]\nOh yeah, yeh raat hamari hai, chal jhoom le zara\n${title} ke rang mein rang de yeh sara jahan\nBeat pe kadam mila, dil se gaa le abhi\nAaj ki shaam kabhi bhoolayegi nahi\n\n[Verse 2]\nChamakte sitaron ke neeche khade hain hum\nHar ek sur mein basa hai naya sa dum\n\n[Bridge]\nHaath utha ke mehsoos kar yeh vibe\nZindagi ki dhun pe ho ja tu live\n\n[Outro]\n(Melodic hook fades out softly)`
        : `[Intro]\n(Atmospheric synths and deep bass pulse)\n\n[Verse 1]\nNeon reflections on the midnight street\nChasing ${title} to a steady beat\nEvery shadow turns to golden light\nWe own the rhythm of the open night\n\n[Pre-Chorus]\nTurn it up, feel the static rise\nBurning bright beneath electric skies\n\n[Chorus]\nHold on to the sound of ${title}\nLouder than the thunder, breaking free\nDancing in the echo, wild and high\nNothing's gonna stop us tonight\n\n[Verse 2]\nHands up high as the bassline drops\nHeartbeats racing and the moment never stops\n\n[Outro]\n(Chorus melody fades with warm synth pads)`);

  return {
    title,
    genre: genreMatch,
    mood,
    bpm,
    language: lang,
    styleTags,
    instrumental,
    duration,
    lyrics,
    lrc: buildLrcFromLyrics(lyrics, duration),
    coverPrompt: `Square vinyl album cover artwork for song titled "${title}", aesthetic ${genreMatch}, ${mood}, dramatic studio lighting, ultra-clean modern music cover art, zero text`,
  };
}

async function buildSongPack(
  prompt: string,
  styleInput: string,
  customLyrics: string,
  instrumental: boolean,
  duration: number,
  mode: "lyrics" | "song",
  geminiKey: string,
  pollinationsKey: string
): Promise<MusicPack> {
  const fallback = buildDeterministicPack(
    prompt,
    styleInput,
    customLyrics,
    instrumental,
    duration
  );

  const safePrompt = escapePromptDelimiters(prompt);
  const safeStyle = escapePromptDelimiters(styleInput);
  const safeCustomLyrics = escapePromptDelimiters(customLyrics.slice(0, 3500));

  const systemInstruction = `You are a Suno AI Grammy-winning Songwriter & Music Producer.
Output ONLY valid JSON (no markdown fences) with exact keys:
{
  "title": "short catchy song title",
  "genre": "concise genre (e.g. Desi Pop, Lo-Fi Hip-Hop, Trap Rap, Acoustic Ballad, Synthwave)",
  "mood": "2-word mood (e.g. Energetic · Euphoric)",
  "bpm": 115,
  "language": "English | Hindi | Roman Urdu | Punjabi",
  "styleTags": "rich Suno-style comma-separated production tags (genre, instruments, vocal timbre, tempo, mix)",
  "lyrics": "complete singable song lyrics formatted with [Intro], [Verse 1], [Pre-Chorus], [Chorus], [Verse 2], [Bridge], [Outro] tags",
  "coverPrompt": "vivid square album artwork visual description with NO text or letters"
}
RULES:
1. If customLyrics are provided below, KEEP those lyrics faithfully (lightly format section tags only if missing) and tailor title, genre, mood, bpm, styleTags, and coverPrompt around them.
2. Match the language requested by the user (English, Hindi, Roman Urdu, or Punjabi). If the user writes in Roman Urdu/Hindi, write expressive poetic Roman Urdu/Hindi lyrics.
3. For mode="${mode}" and duration=${duration}s, size the lyrics naturally (concise catchy verses + memorable hook/chorus for ~${duration}s, or full song structure when mode="lyrics").
4. If instrumental=true, set lyrics to "[Instrumental Arrangement]" and focus styleTags on instrumentation, groove, chords, and dynamics.`;

  const userBody = [
    `Request: "${safePrompt || "Create an original hit song"}"`,
    safeStyle ? `Preferred style/genre: "${safeStyle}"` : "",
    `Instrumental only: ${instrumental}`,
    `Target duration: ${duration}s`,
    safeCustomLyrics ? `Custom / existing lyrics to preserve:\n"""\n${safeCustomLyrics}\n"""` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const applyParsed = (parsed: Record<string, unknown>): MusicPack => {
    const lyrics = customLyrics.trim()
      ? customLyrics.trim()
      : typeof parsed.lyrics === "string" && parsed.lyrics.trim()
        ? parsed.lyrics.trim()
        : fallback.lyrics;
    const bpmNum = Number(parsed.bpm);
    return {
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim().slice(0, 70)
          : fallback.title,
      genre:
        typeof parsed.genre === "string" && parsed.genre.trim()
          ? parsed.genre.trim().slice(0, 48)
          : fallback.genre,
      mood:
        typeof parsed.mood === "string" && parsed.mood.trim()
          ? parsed.mood.trim().slice(0, 48)
          : fallback.mood,
      bpm:
        Number.isFinite(bpmNum) && bpmNum >= 55 && bpmNum <= 190
          ? Math.round(bpmNum)
          : fallback.bpm,
      language:
        typeof parsed.language === "string" && parsed.language.trim()
          ? parsed.language.trim().slice(0, 32)
          : fallback.language,
      styleTags:
        typeof parsed.styleTags === "string" && parsed.styleTags.trim()
          ? parsed.styleTags.trim().slice(0, 260)
          : fallback.styleTags,
      instrumental,
      duration,
      lyrics,
      lrc: buildLrcFromLyrics(lyrics, duration),
      coverPrompt:
        typeof parsed.coverPrompt === "string" && parsed.coverPrompt.trim()
          ? parsed.coverPrompt.trim().slice(0, 300)
          : fallback.coverPrompt,
    };
  };

  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const primary = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const models =
      primary === "gemini-3.5-flash-lite"
        ? [primary, "gemini-3.1-flash-lite"]
        : [primary, "gemini-3.5-flash-lite"];

    for (const model of models) {
      try {
        const res = await Promise.race([
          ai.models.generateContent({
            model,
            contents: userBody,
            config: {
              systemInstruction,
              temperature: 0.75,
              maxOutputTokens: 1200,
              responseMimeType: "application/json",
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Songwriter timeout")), 8000)
          ),
        ]);
        const parsed = res.text ? parseJsonObjectLoose(res.text) : null;
        if (parsed) return applyParsed(parsed);
      } catch (err) {
        console.warn(`Songwriter Gemini ${model} failed:`, err);
      }
    }
  }

  // Pollinations OpenAI-compatible songwriter fallback
  const textEndpoints: Array<{ url: string; headers: Record<string, string> }> = [];
  if (pollinationsKey) {
    textEndpoints.push({
      url: "https://gen.pollinations.ai/v1/chat/completions",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pollinationsKey}`,
      },
    });
  }
  textEndpoints.push({
    url: "https://text.pollinations.ai/openai",
    headers: { "Content-Type": "application/json" },
  });

  for (const ep of textEndpoints) {
    try {
      const res = await fetch(ep.url, {
        method: "POST",
        headers: ep.headers,
        body: JSON.stringify({
          model: "openai",
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: userBody },
          ],
          temperature: 0.75,
          max_tokens: 1200,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      const parsed = typeof text === "string" ? parseJsonObjectLoose(text) : null;
      if (parsed) return applyParsed(parsed);
    } catch (err) {
      console.warn(`Songwriter Pollinations (${ep.url}) failed:`, err);
    }
  }

  return fallback;
}

async function generateAlbumCover(
  coverPrompt: string,
  userId: string,
  pollinationsKey: string
): Promise<string | undefined> {
  if (!pollinationsKey) return undefined;
  const seed = Math.floor(Math.random() * 1_000_000);
  for (const model of ["zimage", "flux"]) {
    try {
      const res = await fetch(
        `https://gen.pollinations.ai/image/${encodeURIComponent(
          coverPrompt
        )}?model=${model}&width=768&height=768&nologo=true&seed=${seed}`,
        {
          headers: {
            Accept: "image/*",
            Authorization: `Bearer ${pollinationsKey}`,
          },
          signal: AbortSignal.timeout(11_000),
        }
      );
      if (!res.ok) continue;
      const ct = (res.headers.get("content-type") || "image/jpeg")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!ct.startsWith("image/") || ct.includes("svg")) continue;
      const buf = await readResponseBytesLimited(res, 6 * 1024 * 1024);
      if (buf.length < 10_000) continue;
      const dataUrl = `data:${ct};base64,${buf.toString("base64")}`;
      return await persistDataUrlToStorage(dataUrl, userId, "images");
    } catch (err) {
      console.warn(`Album cover (${model}) skipped:`, err);
    }
  }
  return undefined;
}

async function generateWithPollinationsMusic(
  pack: MusicPack,
  pollinationsKey: string
): Promise<{ audioDataUrl: string; provider: string } | null> {
  if (!pollinationsKey) return null;

  const compactLyrics = pack.lyrics.replace(/\r?\n+/g, "\n").slice(0, 1400);
  const fullMusicInput = pack.instrumental
    ? `Create an instrumental ${pack.duration}-second ${pack.genre} track. Style: ${pack.styleTags}. Mood: ${pack.mood}. Tempo: ${pack.bpm} BPM.`
    : `Create a ${pack.duration}-second studio song with expressive singing vocals and full musical backing. Title: "${pack.title}". Style: ${pack.styleTags}. Mood: ${pack.mood}. Tempo: ${pack.bpm} BPM.\n\nSing these lyrics:\n${compactLyrics}`;

  const modelsToTry: Array<{
    model: string;
    body: Record<string, unknown>;
    label: string;
  }> = [
    {
      model: "elevenlabs/music-v2.5",
      label: "pollinations:elevenlabs-music-v2.5",
      body: {
        model: "elevenlabs/music-v2.5",
        input: fullMusicInput,
        duration: Math.min(120, Math.max(15, pack.duration)),
        instrumental: pack.instrumental,
        response_format: "mp3",
      },
    },
    {
      model: "elevenlabs/music-v2",
      label: "pollinations:elevenlabs-music-v2",
      body: {
        model: "elevenlabs/music-v2",
        input: fullMusicInput,
        duration: Math.min(120, Math.max(15, pack.duration)),
        instrumental: pack.instrumental,
        response_format: "mp3",
      },
    },
    {
      model: "google/lyria-3.5",
      label: "pollinations:google-lyria-3.5",
      body: {
        model: "google/lyria-3.5",
        input: fullMusicInput,
        response_format: "mp3",
      },
    },
    {
      model: "google/lyria-3-clip-preview",
      label: "pollinations:google-lyria-3-clip",
      body: {
        model: "google/lyria-3-clip-preview",
        input: fullMusicInput,
        response_format: "mp3",
      },
    },
  ];

  if (pack.instrumental) {
    modelsToTry.push({
      model: "stability-ai/stable-audio-3",
      label: "pollinations:stable-audio-3",
      body: {
        model: "stability-ai/stable-audio-3",
        input: `${pack.styleTags}, ${pack.mood}, ${pack.bpm} BPM`,
        seconds: Math.min(60, Math.max(10, pack.duration)),
        response_format: "mp3",
      },
    });
  }

  for (const candidate of modelsToTry) {
    try {
      const res = await fetch("https://gen.pollinations.ai/v1/audio/speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${pollinationsKey}`,
        },
        body: JSON.stringify(candidate.body),
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) {
        console.warn(`Pollinations music ${candidate.model} HTTP ${res.status}`);
        continue;
      }
      const ct = (res.headers.get("content-type") || "audio/mpeg")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!ct.startsWith("audio/") && !ct.includes("octet-stream")) {
        continue;
      }
      const buf = await readResponseBytesLimited(res, 20 * 1024 * 1024);
      if (buf.length < 4000) continue;
      const mime = ct.startsWith("audio/") ? ct : "audio/mpeg";
      return {
        audioDataUrl: `data:${mime};base64,${buf.toString("base64")}`,
        provider: candidate.label,
      };
    } catch (err) {
      console.warn(`Pollinations music ${candidate.model} failed:`, err);
    }
  }

  return null;
}

async function extractGradioAudioFromSse(
  sse: string,
  authHeaders: Record<string, string> | undefined,
  provider: string
): Promise<{ audioDataUrl: string; provider: string }> {
  const inlineMatch = sse.match(
    /data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/i
  );
  if (inlineMatch) {
    const mime = inlineMatch[1].toLowerCase();
    const b64 = inlineMatch[2];
    if (b64.length > 34_000_000) {
      throw new Error("Generated audio exceeds size limit.");
    }
    return {
      audioDataUrl: `data:${mime};base64,${b64}`,
      provider,
    };
  }

  const urlMatch = sse.match(/"url":\s*"([^"]+)"/);
  const audioUrl = urlMatch?.[1];
  if (!audioUrl) {
    throw new Error(`${provider} returned no audio output.`);
  }

  const { buffer, contentType } = await safeFetchRemoteBytes(audioUrl, {
    maxBytes: 24 * 1024 * 1024,
    timeoutMs: 22_000,
    allowedHostSuffixes: ALLOWED_MUSIC_REMOTE_HOSTS,
    authHostSuffixes: [".hf.space", ".huggingface.co"],
    headers: authHeaders,
  });
  const mime = contentType.startsWith("audio/") ? contentType : "audio/wav";
  return {
    audioDataUrl: `data:${mime};base64,${buffer.toString("base64")}`,
    provider,
  };
}

async function generateWithAceStepJamSpace(
  pack: MusicPack,
  hfToken?: string
): Promise<{ audioDataUrl: string; provider: string } | null> {
  const spaceBase = "https://victor-ace-step-jam.hf.space";
  const attempt = async (token?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const startRes = await fetch(`${spaceBase}/gradio_api/call/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        data: [
          pack.styleTags,
          pack.instrumental ? "[instrumental]" : pack.lyrics.slice(0, 1600),
          Math.min(60, Math.max(15, pack.duration)),
          8,
          7,
          -1,
          "",
          0.8,
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!startRes.ok) {
      throw new Error(`ACE-Step-Jam init HTTP ${startRes.status}`);
    }
    const { event_id } = (await startRes.json()) as { event_id?: string };
    if (!event_id) throw new Error("ACE-Step-Jam returned no event_id.");

    const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
    const resultRes = await fetch(
      `${spaceBase}/gradio_api/call/generate/${event_id}`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(65_000),
      }
    );
    if (!resultRes.ok) {
      throw new Error(`ACE-Step-Jam stream HTTP ${resultRes.status}`);
    }
    const sse = await resultRes.text();
    if (sse.includes("event: error")) {
      throw new Error("ACE-Step-Jam inference error.");
    }
    return extractGradioAudioFromSse(
      sse,
      authHeaders,
      token ? "hf-space:ace-step-jam-auth" : "hf-space:ace-step-jam"
    );
  };

  const tokenOrder: Array<string | undefined> = hfToken
    ? [hfToken, undefined]
    : [undefined];
  for (const tok of tokenOrder) {
    try {
      return await attempt(tok);
    } catch (err) {
      console.warn(
        `ACE-Step-Jam (${tok ? "auth" : "anon"}) failed:`,
        err
      );
    }
  }
  return null;
}

async function generateWithAceStepSpace(
  pack: MusicPack,
  hfToken?: string
): Promise<{ audioDataUrl: string; provider: string } | null> {
  const spaceBase = "https://ace-music-ace-step.hf.space";
  const attempt = async (token?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const startRes = await fetch(`${spaceBase}/gradio_api/call/__call__`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        data: [
          Math.min(60, Math.max(15, pack.duration)),
          pack.styleTags,
          pack.instrumental ? "[inst]" : pack.lyrics.slice(0, 1500),
          30,
          15,
          "euler",
          "apg",
          10,
          null,
          0.5,
          0,
          3,
          true,
          false,
          true,
          null,
          0,
          0,
          false,
          0.5,
          null,
          "none",
        ],
      }),
      signal: AbortSignal.timeout(14_000),
    });

    if (!startRes.ok) {
      throw new Error(`ACE-Step init HTTP ${startRes.status}`);
    }
    const { event_id } = (await startRes.json()) as { event_id?: string };
    if (!event_id) throw new Error("ACE-Step returned no event_id.");

    const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
    const resultRes = await fetch(
      `${spaceBase}/gradio_api/call/__call__/${event_id}`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(55_000),
      }
    );
    if (!resultRes.ok) {
      throw new Error(`ACE-Step stream HTTP ${resultRes.status}`);
    }
    const sse = await resultRes.text();
    if (sse.includes("event: error")) {
      throw new Error("ACE-Step inference error.");
    }
    return extractGradioAudioFromSse(
      sse,
      authHeaders,
      token ? "hf-space:ace-step-auth" : "hf-space:ace-step"
    );
  };

  try {
    return await attempt(undefined);
  } catch (anonErr) {
    console.warn("ACE-Step anonymous failed:", anonErr);
    if (hfToken) {
      try {
        return await attempt(hfToken);
      } catch (authErr) {
        console.warn("ACE-Step auth failed:", authErr);
      }
    }
  }
  return null;
}

async function generateWithDiffRhythmSpace(
  pack: MusicPack,
  hfToken?: string
): Promise<{ audioDataUrl: string; provider: string } | null> {
  const spaceBase = "https://aslp-lab-diffrhythm.hf.space";
  const attempt = async (token?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const startRes = await fetch(`${spaceBase}/gradio_api/call/infer_music`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        data: [
          pack.instrumental
            ? "[00:00.00]Instrumental"
            : pack.lrc || buildLrcFromLyrics(pack.lyrics, pack.duration),
          null,
          pack.styleTags,
          0,
          true,
          32,
          4,
          "mp3",
          "euler",
          "speed first",
          95,
        ],
      }),
      signal: AbortSignal.timeout(14_000),
    });

    if (!startRes.ok) {
      throw new Error(`DiffRhythm init HTTP ${startRes.status}`);
    }
    const { event_id } = (await startRes.json()) as { event_id?: string };
    if (!event_id) throw new Error("DiffRhythm returned no event_id.");

    const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
    const resultRes = await fetch(
      `${spaceBase}/gradio_api/call/infer_music/${event_id}`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(55_000),
      }
    );
    if (!resultRes.ok) {
      throw new Error(`DiffRhythm stream HTTP ${resultRes.status}`);
    }
    const sse = await resultRes.text();
    if (sse.includes("event: error")) {
      throw new Error("DiffRhythm inference error.");
    }
    const urlMatch = sse.match(/"url":\s*"([^"]+)"/);
    const audioUrl = urlMatch?.[1];
    if (!audioUrl) throw new Error("DiffRhythm returned no audio URL.");

    const { buffer, contentType } = await safeFetchRemoteBytes(audioUrl, {
      maxBytes: 24 * 1024 * 1024,
      timeoutMs: 22_000,
      allowedHostSuffixes: ALLOWED_MUSIC_REMOTE_HOSTS,
      authHostSuffixes: [".hf.space", ".huggingface.co"],
      headers: authHeaders,
    });
    const mime = contentType.startsWith("audio/") ? contentType : "audio/mpeg";
    return {
      audioDataUrl: `data:${mime};base64,${buffer.toString("base64")}`,
      provider: token ? "hf-space:diffrhythm-auth" : "hf-space:diffrhythm",
    };
  };

  try {
    return await attempt(undefined);
  } catch (anonErr) {
    console.warn("DiffRhythm anonymous failed:", anonErr);
    if (hfToken) {
      try {
        return await attempt(hfToken);
      } catch (authErr) {
        console.warn("DiffRhythm auth failed:", authErr);
      }
    }
  }
  return null;
}

async function generateWithMusicGenSpace(
  pack: MusicPack,
  hfToken?: string
): Promise<{ audioDataUrl: string; provider: string } | null> {
  const spaceBase = "https://facebook-musicgen.hf.space";
  const attempt = async (token?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const startRes = await fetch(`${spaceBase}/gradio_api/call/predict_batched`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        data: [`${pack.styleTags}, ${pack.mood}, ${pack.bpm} BPM`, null],
      }),
      signal: AbortSignal.timeout(14_000),
    });

    if (!startRes.ok) {
      throw new Error(`MusicGen init HTTP ${startRes.status}`);
    }
    const { event_id } = (await startRes.json()) as { event_id?: string };
    if (!event_id) throw new Error("MusicGen returned no event_id.");

    const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
    const resultRes = await fetch(
      `${spaceBase}/gradio_api/call/predict_batched/${event_id}`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(45_000),
      }
    );
    if (!resultRes.ok) {
      throw new Error(`MusicGen stream HTTP ${resultRes.status}`);
    }
    const sse = await resultRes.text();
    if (sse.includes("event: error")) {
      throw new Error("MusicGen inference error.");
    }
    const urlMatch = sse.match(/"url":\s*"([^"]+)"/);
    const audioUrl = urlMatch?.[1];
    if (!audioUrl) throw new Error("MusicGen returned no audio URL.");

    const { buffer, contentType } = await safeFetchRemoteBytes(audioUrl, {
      maxBytes: 24 * 1024 * 1024,
      timeoutMs: 22_000,
      allowedHostSuffixes: ALLOWED_MUSIC_REMOTE_HOSTS,
      authHostSuffixes: [".hf.space", ".huggingface.co"],
      headers: authHeaders,
    });
    const mime = contentType.startsWith("audio/") ? contentType : "audio/wav";
    return {
      audioDataUrl: `data:${mime};base64,${buffer.toString("base64")}`,
      provider: token ? "hf-space:musicgen-auth" : "hf-space:musicgen",
    };
  };

  try {
    return await attempt(undefined);
  } catch (anonErr) {
    console.warn("MusicGen anonymous failed:", anonErr);
    if (hfToken) {
      try {
        return await attempt(hfToken);
      } catch (authErr) {
        console.warn("MusicGen auth failed:", authErr);
      }
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";
    if (!token) {
      return errorResponse("Please sign in first.", 401);
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !publishableKey) {
      return errorResponse("Database configuration is missing.", 500);
    }

    const supabase = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }
    if (isUserAccountBanned(authData.user)) {
      return errorResponse("This account has been suspended.", 403);
    }

    const rl = checkMemoryRateLimit(`music-list:${authData.user.id}`, 40, 60_000);
    if (!rl.allowed) {
      return errorResponse("Too many requests. Please slow down.", 429);
    }

    const { data: rows, error: listErr } = await supabase
      .from("conversations")
      .select("id, title, messages, updated_at")
      .eq("user_id", authData.user.id)
      .order("updated_at", { ascending: false })
      .limit(30);

    if (listErr) {
      console.error("Load music library error:", listErr);
      return errorResponse("Could not load music library.", 500);
    }

    const tracks: Array<{
      id: string;
      chatId: string;
      audio?: string;
      musicPack: MusicPack;
      summary: string;
      updatedAt: string;
    }> = [];

    for (const row of rows || []) {
      const msgs = Array.isArray(row.messages) ? (row.messages as Message[]) : [];
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        const msg = msgs[i];
        if (msg.role === "assistant" && msg.musicPack) {
          tracks.push({
            id: `${row.id}-${i}`,
            chatId: row.id,
            ...(msg.audio ? { audio: msg.audio } : {}),
            musicPack: msg.musicPack,
            summary: msg.content,
            updatedAt: row.updated_at,
          });
        }
      }
    }

    return NextResponse.json({
      tracks: tracks.slice(0, 40),
    });
  } catch (err) {
    console.error("Music library GET error:", err);
    return errorResponse("Could not load music library.", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!token) {
      return errorResponse("Please sign in first.", 401);
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !publishableKey) {
      return errorResponse("Database configuration is missing.", 500);
    }

    const body = await readJsonBodySafe(request, 256 * 1024);
    const mode: "lyrics" | "song" = body.mode === "lyrics" ? "lyrics" : "song";
    const rawPrompt = String(body.prompt || "")
      .replace(/^(?:\[(?:Music|Song|Lyrics)\]\s*)+/gi, "")
      .trim();
    const styleInput =
      typeof body.style === "string" ? body.style.trim().slice(0, 240) : "";
    let customLyrics =
      typeof body.lyrics === "string" ? body.lyrics.trim().slice(0, 4000) : "";
    const instrumental = Boolean(body.instrumental);
    const duration = Math.min(60, Math.max(15, Math.round(Number(body.duration) || 35)));
    const chatId = body.chatId ? String(body.chatId) : null;

    if (!rawPrompt && !customLyrics && !styleInput) {
      return errorResponse(
        "Please describe the song, style, or lyrics you want to create.",
        400
      );
    }
    if (rawPrompt.length > 2500) {
      return errorResponse("Song prompt must be under 2500 characters.", 400);
    }
    if (chatId && !isValidUuid(chatId)) {
      return errorResponse("Invalid conversation ID.", 400);
    }

    const supabase = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }
    if (isUserAccountBanned(authData.user)) {
      return errorResponse("This account has been suspended.", 403);
    }

    const [
      { data: allowed, error: quotaError },
      { data: conversation, error: conversationError },
    ] = await Promise.all([
      supabase.rpc("consume_ai_request"),
      chatId
        ? supabase
            .from("conversations")
            .select("id, messages")
            .eq("id", chatId)
            .eq("user_id", authData.user.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (quotaError) {
      console.error("Music rate limit RPC error:", quotaError);
      return errorResponse("Usage protection is unavailable.", 503);
    }
    if (!allowed) {
      return errorResponse(
        "You've reached 10 AI requests per minute. Please wait.",
        429
      );
    }
    if (conversationError) {
      console.error(conversationError);
      return errorResponse("Could not load conversation.", 500);
    }
    if (chatId && !conversation) {
      return errorResponse("Conversation not found.", 404);
    }

    const history: Message[] =
      conversation && Array.isArray(conversation.messages)
        ? (conversation.messages as Message[])
        : [];
    if (history.length >= 100) {
      return errorResponse("Conversation limit reached.", 400);
    }

    // If the user says "make this song" / "turn this into a song" without inline lyrics,
    // pull the most recent musicPack lyrics or lyrical assistant response from chat history.
    let inheritedStyle = styleInput;
    if (mode === "song" && !customLyrics && !instrumental && history.length > 0) {
      const latestWithPack = [...history]
        .reverse()
        .find((m) => m.role === "assistant" && m.musicPack?.lyrics);
      if (latestWithPack?.musicPack) {
        const refIntent =
          /\b(this|that|these|those|previous|last|is|ye|in|upar|pehle)\b/i.test(
            rawPrompt
          ) || rawPrompt.split(/\s+/).length <= 6;
        if (refIntent) {
          customLyrics = latestWithPack.musicPack.lyrics.slice(0, 4000);
          if (!inheritedStyle) inheritedStyle = latestWithPack.musicPack.styleTags;
        }
      } else {
        const latestLyricalMsg = [...history]
          .reverse()
          .find(
            (m) =>
              m.role === "assistant" &&
              /\[(verse|chorus|bridge|intro|hook)/i.test(m.content || "")
          );
        if (latestLyricalMsg) {
          customLyrics = latestLyricalMsg.content.slice(0, 4000);
        }
      }
    }

    const serviceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
    const supabaseAdmin =
      mode === "song" && serviceKey
        ? createClient(url, serviceKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : null;

    let walletMeta: Record<string, unknown> = {};
    let currentTokens = 0;
    let isInfiniteTokens = false;

    if (mode === "song") {
      if (!supabaseAdmin) {
        return errorResponse("Token billing service is not configured.", 500);
      }
      const { data: freshUserData, error: freshErr } =
        await supabaseAdmin.auth.admin.getUserById(authData.user.id);
      if (freshErr || !freshUserData.user) {
        return errorResponse("Could not verify your token balance.", 500);
      }
      walletMeta = (freshUserData.user.app_metadata || {}) as Record<
        string,
        unknown
      >;
      const walletState = readTokenStateFromMeta(walletMeta, authData.user.email);
      currentTokens = walletState.tokens;
      isInfiniteTokens = walletState.isInfinite;
      if (!isInfiniteTokens && currentTokens < SONG_TOKEN_COST) {
        return NextResponse.json(
          {
            error: `You need ${SONG_TOKEN_COST} tokens to generate a song (you have ${currentTokens}). Click "Claim 150 Tokens" at the top!`,
            code: "INSUFFICIENT_TOKENS",
            tokens: currentTokens,
            isInfinite: false,
            required: SONG_TOKEN_COST,
          },
          { status: 402 }
        );
      }
    }

    const geminiKey = process.env.GEMINI_API_KEY || "";
    const pollinationsKey = process.env.POLLINATIONS_API_KEY || "";
    const hfToken = process.env.HF_TOKEN || "";

    const pack = await buildSongPack(
      rawPrompt || "Create a hit song",
      inheritedStyle,
      customLyrics,
      instrumental,
      duration,
      mode,
      geminiKey,
      pollinationsKey
    );

    if (mode === "lyrics") {
      const assistantText = `✍ Lyrics ready for **"${pack.title}"** (${pack.genre} · ${pack.bpm} BPM). Click **Make This Song (50 Tokens)** below to produce the full track in Music Studio!`;
      const userLabel = `[Lyrics] ${rawPrompt || styleInput || pack.title}`;
      const newHistory: Message[] = [
        ...history,
        { role: "user", content: userLabel },
        { role: "assistant", content: assistantText, musicPack: pack },
      ];

      let savedChatId = chatId;
      if (savedChatId) {
        const { error } = await supabase
          .from("conversations")
          .update({
            messages: newHistory,
            updated_at: new Date().toISOString(),
          })
          .eq("id", savedChatId)
          .eq("user_id", authData.user.id);
        if (error) {
          console.error(error);
          return errorResponse("Could not save lyrics.", 500);
        }
      } else {
        const { data, error } = await supabase
          .from("conversations")
          .insert({
            user_id: authData.user.id,
            title: `✍ ${pack.title.slice(0, 65)}`,
            messages: newHistory,
          })
          .select("id")
          .single();
        if (error || !data) {
          console.error(error);
          return errorResponse("Could not create conversation.", 500);
        }
        savedChatId = data.id;
      }

      return NextResponse.json({
        success: true,
        mode: "lyrics",
        chatId: savedChatId,
        audio: null,
        musicPack: pack,
        summary: assistantText,
      });
    }

    // Deduct 50 tokens for non-infinite users; automatically refund if all cloud audio engines fail.
    let tokensRemaining = currentTokens;
    let tokensSpent = 0;
    if (supabaseAdmin && !isInfiniteTokens) {
      const deducted = Math.max(0, currentTokens - SONG_TOKEN_COST);
      const { error: deductErr } =
        await supabaseAdmin.auth.admin.updateUserById(authData.user.id, {
          app_metadata: {
            ...walletMeta,
            music_tokens: deducted,
          },
        });
      if (deductErr) {
        console.error("Failed to deduct music tokens:", deductErr);
        return errorResponse("Could not process 50 token charge.", 500);
      }
      tokensRemaining = deducted;
      tokensSpent = SONG_TOKEN_COST;
    }

    // Song generation: run cover art + multi-provider audio synthesis in parallel.
    const coverPromise = generateAlbumCover(
      pack.coverPrompt,
      authData.user.id,
      pollinationsKey
    );

    const audioPromise = (async () => {
      const jam = await generateWithAceStepJamSpace(pack, hfToken);
      if (jam) return jam;

      const polMusic = await generateWithPollinationsMusic(pack, pollinationsKey);
      if (polMusic) return polMusic;

      const ace = await generateWithAceStepSpace(pack, hfToken);
      if (ace) return ace;

      const diff = await generateWithDiffRhythmSpace(pack, hfToken);
      if (diff) return diff;

      const mg = await generateWithMusicGenSpace(pack, hfToken);
      if (mg) return mg;

      return null;
    })();

    const [coverUrl, generatedAudio] = await Promise.all([
      coverPromise,
      audioPromise,
    ]);

    if (coverUrl) pack.coverImage = coverUrl;
    if (generatedAudio) pack.provider = generatedAudio.provider;

    const storedAudio = generatedAudio
      ? await persistDataUrlToStorage(
          generatedAudio.audioDataUrl,
          authData.user.id,
          "audio"
        )
      : null;

    // Refund 50 tokens fairly if all audio synthesis servers were unavailable.
    if (!storedAudio && supabaseAdmin && tokensSpent > 0) {
      const { error: refundErr } =
        await supabaseAdmin.auth.admin.updateUserById(authData.user.id, {
          app_metadata: {
            ...walletMeta,
            music_tokens: currentTokens,
          },
        });
      if (!refundErr) {
        tokensRemaining = currentTokens;
        tokensSpent = 0;
      }
    }

    const assistantText = storedAudio
      ? `🎵 **"${pack.title}"** (${pack.genre} · ${pack.mood} · ${pack.bpm} BPM) is ready!${
          isInfiniteTokens ? " (∞ Unlimited)" : ` (-${SONG_TOKEN_COST} tokens)`
        }`
      : `🎵 Created Music Studio pack for **"${pack.title}"** (${pack.genre} · ${pack.bpm} BPM). Cloud vocal engines are busy right now — ${
          isInfiniteTokens ? "tap Play Beat Synth or Retry!" : "your 50 tokens were refunded, and you can play the instant Beat Synth or Retry!"
        }`;

    const userLabel = `[Music] ${rawPrompt || styleInput || pack.title}`;
    const newHistory: Message[] = [
      ...history,
      { role: "user", content: userLabel },
      {
        role: "assistant",
        content: assistantText,
        ...(storedAudio ? { audio: storedAudio } : {}),
        musicPack: pack,
      },
    ];

    let savedChatId = chatId;
    if (savedChatId) {
      const { error } = await supabase
        .from("conversations")
        .update({
          messages: newHistory,
          updated_at: new Date().toISOString(),
        })
        .eq("id", savedChatId)
        .eq("user_id", authData.user.id);
      if (error) {
        console.error(error);
        return errorResponse("Could not save generated song.", 500);
      }
    } else {
      const { data, error } = await supabase
        .from("conversations")
        .insert({
          user_id: authData.user.id,
          title: `🎵 ${pack.title.slice(0, 65)}`,
          messages: newHistory,
        })
        .select("id")
        .single();
      if (error || !data) {
        console.error(error);
        return errorResponse("Could not create conversation.", 500);
      }
      savedChatId = data.id;
    }

    return NextResponse.json({
      success: true,
      mode: "song",
      chatId: savedChatId,
      audio: storedAudio,
      audioUnavailable: !storedAudio,
      musicPack: pack,
      summary: assistantText,
      provider: generatedAudio?.provider || "music-studio-pack",
      tokensRemaining,
      tokensSpent,
      isInfinite: isInfiniteTokens,
    });
  } catch (err) {
    if (err instanceof RequestValidationError) {
      return errorResponse(err.message, err.status);
    }
    console.error("ASTRION music generation error:", err);
    return errorResponse(
      "AI Music Studio is temporarily busy. Please try again.",
      500
    );
  }
}
