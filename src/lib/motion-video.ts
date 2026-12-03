export type MotionVideoResult = {
  url: string;
  duration: number;
  ext: "mp4" | "webm";
  hasAudio: boolean;
};

type CameraStyle = "zoom-in" | "pan-right" | "zoom-out" | "pan-left";

const CAMERA_SEQUENCE: CameraStyle[] = [
  "zoom-in",
  "pan-right",
  "zoom-out",
  "pan-left",
];

function pickRecorderMime(withAudio: boolean): {
  mimeType: string;
  ext: "mp4" | "webm";
} | null {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return null;
  }
  const candidates: Array<{ mimeType: string; ext: "mp4" | "webm" }> = withAudio
    ? [
        { mimeType: "video/webm;codecs=vp9,opus", ext: "webm" },
        { mimeType: "video/webm;codecs=vp8,opus", ext: "webm" },
        { mimeType: "video/webm", ext: "webm" },
        { mimeType: "video/mp4", ext: "mp4" },
      ]
    : [
        { mimeType: "video/webm;codecs=vp9", ext: "webm" },
        { mimeType: "video/webm;codecs=vp8", ext: "webm" },
        { mimeType: "video/webm", ext: "webm" },
        { mimeType: "video/mp4", ext: "mp4" },
      ];
  for (const c of candidates) {
    if (
      typeof MediaRecorder.isTypeSupported === "function" &&
      MediaRecorder.isTypeSupported(c.mimeType)
    ) {
      return c;
    }
  }
  return { mimeType: "", ext: "webm" };
}

function loadCorsImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function prepareAudioTrack(
  audioUrl?: string
): Promise<{
  track: MediaStreamTrack;
  start: () => void;
  cleanup: () => void;
} | null> {
  if (!audioUrl || typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    const res = await fetch(audioUrl);
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    const ctx = new AudioCtx();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    const source = ctx.createBufferSource();
    source.buffer = audioBuf;
    const dest = ctx.createMediaStreamDestination();
    source.connect(dest);
    const track = dest.stream.getAudioTracks()[0];
    if (!track) {
      void ctx.close().catch(() => null);
      return null;
    }
    return {
      track,
      start: () => {
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => null);
        }
        source.start(0);
      },
      cleanup: () => {
        try {
          source.stop();
        } catch {
          // ignore if already stopped
        }
        void ctx.close().catch(() => null);
      },
    };
  } catch {
    return null;
  }
}

function drawSceneImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dims: { w: number; h: number },
  progress: number,
  style: CameraStyle,
  alpha: number
) {
  const ease = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, progress)));
  const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasAspect = dims.w / dims.h;
  const coverW = imgAspect > canvasAspect ? dims.h * imgAspect : dims.w;
  const coverH = imgAspect > canvasAspect ? dims.h : dims.w / imgAspect;

  let zoom = 1.04;
  let panX = 0;
  let panY = 0;

  if (style === "zoom-in") {
    zoom = 1.02 + ease * 0.14;
    panX = (ease - 0.5) * dims.w * 0.03;
    panY = (0.5 - ease) * dims.h * 0.02;
  } else if (style === "pan-right") {
    zoom = 1.12;
    panX = (0.5 - ease) * dims.w * 0.09;
    panY = (ease - 0.5) * dims.h * 0.02;
  } else if (style === "zoom-out") {
    zoom = 1.16 - ease * 0.13;
    panX = (0.5 - ease) * dims.w * 0.03;
    panY = (ease - 0.5) * dims.h * 0.03;
  } else {
    zoom = 1.12;
    panX = (ease - 0.5) * dims.w * 0.09;
    panY = (0.5 - ease) * dims.h * 0.02;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(dims.w / 2 + panX, dims.h / 2 + panY);
  ctx.scale(zoom, zoom);
  ctx.drawImage(img, -coverW / 2, -coverH / 2, coverW, coverH);
  ctx.restore();
}

/**
 * Renders a full-length (1-20s) multi-scene cinematic video directly in the browser
 * with smooth crossfade transitions, varied camera motion, subtitles, and embedded AI voiceover.
 */
export async function renderMotionVideoFromKeyframes(options: {
  keyframes: string[];
  aspectRatio: "16:9" | "9:16" | "1:1";
  durationSec: number;
  audioUrl?: string;
  subtitleText?: string;
  onProgress?: (percent: number, sceneNum: number, totalScenes: number) => void;
}): Promise<MotionVideoResult | null> {
  const { keyframes, aspectRatio, durationSec, audioUrl, subtitleText, onProgress } =
    options;
  if (typeof document === "undefined" || keyframes.length === 0) return null;

  const loaded = (await Promise.all(keyframes.map(loadCorsImage))).filter(
    (img): img is HTMLImageElement =>
      Boolean(img && img.naturalWidth > 0 && img.naturalHeight > 0)
  );
  if (loaded.length === 0) return null;

  const totalDuration = Math.min(20, Math.max(1, Math.round(durationSec || 5)));
  const virtualSceneCount =
    loaded.length > 1
      ? loaded.length
      : Math.min(4, Math.max(1, Math.ceil(totalDuration / 5)));

  const dims =
    aspectRatio === "9:16"
      ? { w: 540, h: 960 }
      : aspectRatio === "16:9"
        ? { w: 960, h: 540 }
        : { w: 720, h: 720 };

  const canvas = document.createElement("canvas");
  canvas.width = dims.w;
  canvas.height = dims.h;
  if (typeof canvas.captureStream !== "function") return null;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const audioSetup = await prepareAudioTrack(audioUrl);
  const picked = pickRecorderMime(Boolean(audioSetup));
  if (!picked) {
    audioSetup?.cleanup();
    return null;
  }

  const videoStream = canvas.captureStream(24);
  const combinedStream = new MediaStream(videoStream.getVideoTracks());
  if (audioSetup) {
    combinedStream.addTrack(audioSetup.track);
  }

  const recorder = picked.mimeType
    ? new MediaRecorder(combinedStream, {
        mimeType: picked.mimeType,
        videoBitsPerSecond: 2_400_000,
      })
    : new MediaRecorder(combinedStream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const particles = Array.from({ length: 20 }, (_, i) => ({
    x: ((i * 73) % 100) / 100,
    y: ((i * 41) % 100) / 100,
    r: 1.2 + (i % 3) * 0.8,
    speed: 0.04 + (i % 4) * 0.015,
    alpha: 0.14 + (i % 3) * 0.07,
  }));

  const cleanCaption = (subtitleText || "").replace(/\s+/g, " ").trim();

  return new Promise((resolve) => {
    let rafId = 0;
    const startedAt = performance.now();
    const totalMs = totalDuration * 1000;
    const sceneMs = totalMs / virtualSceneCount;
    const fadeMs = Math.min(500, sceneMs * 0.22);
    let lastReportedPct = -1;

    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      audioSetup?.cleanup();
      const blob = new Blob(chunks, {
        type: picked.mimeType || "video/webm",
      });
      if (blob.size === 0) {
        resolve(null);
        return;
      }
      resolve({
        url: URL.createObjectURL(blob),
        duration: totalDuration,
        ext: picked.ext,
        hasAudio: Boolean(audioSetup),
      });
    };

    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      audioSetup?.cleanup();
      resolve(null);
    };

    const drawFrame = (now: number) => {
      const elapsed = Math.max(0, now - startedAt);
      const globalT = Math.min(1, elapsed / totalMs);

      const sceneIdx = Math.min(
        virtualSceneCount - 1,
        Math.floor(elapsed / sceneMs)
      );
      const sceneElapsed = elapsed - sceneIdx * sceneMs;
      const sceneT = Math.min(1, sceneElapsed / sceneMs);

      const currentImg = loaded[sceneIdx % loaded.length];
      const currentStyle = CAMERA_SEQUENCE[sceneIdx % CAMERA_SEQUENCE.length];

      ctx.clearRect(0, 0, dims.w, dims.h);
      drawSceneImage(ctx, currentImg, dims, sceneT, currentStyle, 1);

      // Smooth crossfade from previous scene at scene start.
      if (sceneIdx > 0 && sceneElapsed < fadeMs) {
        const prevImg = loaded[(sceneIdx - 1) % loaded.length];
        const prevStyle = CAMERA_SEQUENCE[(sceneIdx - 1) % CAMERA_SEQUENCE.length];
        const prevAlpha = 1 - sceneElapsed / fadeMs;
        drawSceneImage(ctx, prevImg, dims, 1, prevStyle, prevAlpha);
      }

      // Cinematic vignette.
      const grad = ctx.createRadialGradient(
        dims.w / 2,
        dims.h / 2,
        dims.w * 0.25,
        dims.w / 2,
        dims.h / 2,
        Math.max(dims.w, dims.h) * 0.74
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, "rgba(4,7,15,0.36)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, dims.w, dims.h);

      // Floating atmospheric light motes.
      for (const p of particles) {
        const px = ((p.x + globalT * p.speed) % 1) * dims.w;
        const py = ((p.y - globalT * p.speed * 1.4 + 1) % 1) * dims.h;
        ctx.fillStyle = `rgba(255, 240, 200, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Clean subtle caption pill when voiceover/dialogue text is available.
      if (cleanCaption && globalT > 0.04 && globalT < 0.96) {
        ctx.save();
        const fontSize = Math.max(15, Math.round(dims.w * 0.03));
        ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const snippet =
          cleanCaption.length > 64
            ? `${cleanCaption.slice(0, 62)}...`
            : cleanCaption;
        const yPos = dims.h * 0.88;
        ctx.lineWidth = Math.max(3, fontSize * 0.22);
        ctx.strokeStyle = "rgba(0,0,0,0.8)";
        ctx.strokeText(snippet, dims.w / 2, yPos, dims.w * 0.88);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(snippet, dims.w / 2, yPos, dims.w * 0.88);
        ctx.restore();
      }

      const pct = Math.min(99, Math.round(globalT * 100));
      if (onProgress && pct !== lastReportedPct) {
        lastReportedPct = pct;
        onProgress(pct, sceneIdx + 1, virtualSceneCount);
      }

      if (elapsed < totalMs) {
        rafId = requestAnimationFrame(drawFrame);
      } else if (recorder.state === "recording") {
        onProgress?.(100, virtualSceneCount, virtualSceneCount);
        recorder.stop();
      }
    };

    recorder.start(250);
    audioSetup?.start();
    rafId = requestAnimationFrame(drawFrame);
  });
}

/**
 * Stitches multiple cloud-rendered 5s AI video clips + audio into one continuous
 * full-length 10-20s video file in the browser.
 */
export async function mergeVideoClipsWithAudio(options: {
  clipUrls: string[];
  aspectRatio: "16:9" | "9:16" | "1:1";
  audioUrl?: string;
  onProgress?: (clipNum: number, totalClips: number) => void;
}): Promise<MotionVideoResult | null> {
  const { clipUrls, aspectRatio, audioUrl, onProgress } = options;
  if (typeof document === "undefined" || clipUrls.length === 0) return null;

  const dims =
    aspectRatio === "9:16"
      ? { w: 540, h: 960 }
      : aspectRatio === "16:9"
        ? { w: 960, h: 540 }
        : { w: 720, h: 720 };

  const canvas = document.createElement("canvas");
  canvas.width = dims.w;
  canvas.height = dims.h;
  if (typeof canvas.captureStream !== "function") return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const audioSetup = await prepareAudioTrack(audioUrl);
  const picked = pickRecorderMime(Boolean(audioSetup));
  if (!picked) {
    audioSetup?.cleanup();
    return null;
  }

  const videoStream = canvas.captureStream(24);
  const combinedStream = new MediaStream(videoStream.getVideoTracks());
  if (audioSetup) combinedStream.addTrack(audioSetup.track);

  const recorder = picked.mimeType
    ? new MediaRecorder(combinedStream, {
        mimeType: picked.mimeType,
        videoBitsPerSecond: 2_800_000,
      })
    : new MediaRecorder(combinedStream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  let totalDuration = 0;

  return new Promise((resolve) => {
    let stopped = false;

    recorder.onstop = () => {
      audioSetup?.cleanup();
      const blob = new Blob(chunks, {
        type: picked.mimeType || "video/webm",
      });
      if (blob.size === 0) {
        resolve(null);
        return;
      }
      resolve({
        url: URL.createObjectURL(blob),
        duration: Math.max(1, Math.round(totalDuration)),
        ext: picked.ext,
        hasAudio: Boolean(audioSetup),
      });
    };

    recorder.onerror = () => {
      stopped = true;
      audioSetup?.cleanup();
      resolve(null);
    };

    const run = async () => {
      recorder.start(250);
      audioSetup?.start();

      for (let i = 0; i < clipUrls.length; i++) {
        if (stopped) break;
        onProgress?.(i + 1, clipUrls.length);
        const clipUrl = clipUrls[i];

        await new Promise<void>((clipDone) => {
          const v = document.createElement("video");
          if (!clipUrl.startsWith("data:") && !clipUrl.startsWith("blob:")) {
            v.crossOrigin = "anonymous";
          }
          v.muted = true;
          v.playsInline = true;
          v.src = clipUrl;

          let raf = 0;
          const finish = () => {
            cancelAnimationFrame(raf);
            if (Number.isFinite(v.duration) && v.duration > 0) {
              totalDuration += v.duration;
            } else {
              totalDuration += 5;
            }
            v.src = "";
            clipDone();
          };

          const draw = () => {
            if (v.paused || v.ended) return;
            ctx.drawImage(v, 0, 0, dims.w, dims.h);
            raf = requestAnimationFrame(draw);
          };

          v.onended = finish;
          v.onerror = finish;
          v.oncanplay = () => {
            void v
              .play()
              .then(() => {
                raf = requestAnimationFrame(draw);
              })
              .catch(finish);
          };
        });
      }

      if (recorder.state === "recording") {
        recorder.stop();
      }
    };

    void run();
  });
}
