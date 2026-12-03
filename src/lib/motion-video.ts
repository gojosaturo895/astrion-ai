export type MotionVideoResult = {
  url: string;
  duration: number;
  ext: "mp4" | "webm";
};

function pickRecorderMime(): { mimeType: string; ext: "mp4" | "webm" } | null {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return null;
  }
  const candidates: Array<{ mimeType: string; ext: "mp4" | "webm" }> = [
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

/**
 * Renders a smooth Ken Burns cinematic motion video directly in the browser
 * when cloud ZeroGPU video servers are busy or out of quota.
 */
export async function renderMotionVideoFromKeyframe(
  keyframeSrc: string,
  aspectRatio: "16:9" | "9:16" | "1:1",
  requestedDurationSec: number
): Promise<MotionVideoResult | null> {
  if (typeof document === "undefined" || !keyframeSrc) return null;

  const picked = pickRecorderMime();
  if (!picked) return null;

  const img = await loadCorsImage(keyframeSrc);
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;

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

  const renderSec = Math.min(6, Math.max(3, Math.round(requestedDurationSec || 5)));
  const stream = canvas.captureStream(24);
  const recorder = picked.mimeType
    ? new MediaRecorder(stream, {
        mimeType: picked.mimeType,
        videoBitsPerSecond: 2_200_000,
      })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  // Pre-seed subtle atmospheric light particles for cinematic depth.
  const particles = Array.from({ length: 18 }, (_, i) => ({
    x: ((i * 73) % 100) / 100,
    y: ((i * 41) % 100) / 100,
    r: 1.2 + (i % 3) * 0.8,
    speed: 0.03 + (i % 4) * 0.015,
    alpha: 0.14 + (i % 3) * 0.08,
  }));

  const imgAspect = img.naturalWidth / img.naturalHeight;
  const canvasAspect = dims.w / dims.h;
  const coverW = imgAspect > canvasAspect ? dims.h * imgAspect : dims.w;
  const coverH = imgAspect > canvasAspect ? dims.h : dims.w / imgAspect;

  return new Promise((resolve) => {
    let rafId = 0;
    const startedAt = performance.now();
    const totalMs = renderSec * 1000;

    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      const blob = new Blob(chunks, {
        type: picked.mimeType || "video/webm",
      });
      if (blob.size === 0) {
        resolve(null);
        return;
      }
      resolve({
        url: URL.createObjectURL(blob),
        duration: renderSec,
        ext: picked.ext,
      });
    };

    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      resolve(null);
    };

    const drawFrame = (now: number) => {
      const t = Math.min(1, (now - startedAt) / totalMs);
      const ease = 0.5 - 0.5 * Math.cos(Math.PI * t);

      const zoom = 1.02 + ease * 0.11;
      const panX = (ease - 0.5) * dims.w * 0.05;
      const panY = (0.5 - ease) * dims.h * 0.03;

      ctx.clearRect(0, 0, dims.w, dims.h);
      ctx.save();
      ctx.translate(dims.w / 2 + panX, dims.h / 2 + panY);
      ctx.scale(zoom, zoom);
      ctx.drawImage(img, -coverW / 2, -coverH / 2, coverW, coverH);
      ctx.restore();

      // Subtle cinematic vignette.
      const grad = ctx.createRadialGradient(
        dims.w / 2,
        dims.h / 2,
        dims.w * 0.25,
        dims.w / 2,
        dims.h / 2,
        Math.max(dims.w, dims.h) * 0.72
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, "rgba(4,7,15,0.34)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, dims.w, dims.h);

      // Gentle drifting light motes.
      for (const p of particles) {
        const px = ((p.x + t * p.speed) % 1) * dims.w;
        const py = ((p.y - t * p.speed * 1.4 + 1) % 1) * dims.h;
        ctx.fillStyle = `rgba(255, 240, 200, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (now - startedAt < totalMs) {
        rafId = requestAnimationFrame(drawFrame);
      } else if (recorder.state === "recording") {
        recorder.stop();
      }
    };

    recorder.start(250);
    rafId = requestAnimationFrame(drawFrame);
  });
}
