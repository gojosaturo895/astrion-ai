"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type EditTab = "ai" | "adjust" | "crop" | "draw";
type AspectOption = "auto" | "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
type CropPreset = "free" | "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
type TextPosition = "top" | "center" | "bottom";

type FilterPreset = {
  id: string;
  label: string;
  brightness: number;
  contrast: number;
  saturate: number;
  sepia: number;
  grayscale: number;
};

type Stroke = {
  points: Array<{ x: number; y: number }>; // normalized 0..1
  color: string;
  size: number; // relative to 1000px base
};

type TextOverlay = {
  text: string;
  color: string;
  size: number; // relative to 1000px base
  position: TextPosition;
};

type CropBox = { x: number; y: number; w: number; h: number }; // normalized 0..1

const FILTER_PRESETS: FilterPreset[] = [
  { id: "original", label: "Original", brightness: 100, contrast: 100, saturate: 100, sepia: 0, grayscale: 0 },
  { id: "vivid", label: "Vivid", brightness: 104, contrast: 116, saturate: 138, sepia: 0, grayscale: 0 },
  { id: "bw", label: "B&W", brightness: 102, contrast: 118, saturate: 0, sepia: 0, grayscale: 100 },
  { id: "warm", label: "Warm", brightness: 103, contrast: 106, saturate: 118, sepia: 24, grayscale: 0 },
  { id: "cool", label: "Cool", brightness: 100, contrast: 108, saturate: 92, sepia: 0, grayscale: 0 },
  { id: "vintage", label: "Vintage", brightness: 98, contrast: 92, saturate: 82, sepia: 42, grayscale: 0 },
  { id: "dramatic", label: "Dramatic", brightness: 94, contrast: 134, saturate: 110, sepia: 8, grayscale: 0 },
];

const QUICK_AI_PROMPTS = [
  "Remove background and make it clean studio white",
  "Change lighting to warm golden hour sunset",
  "Transform into 2D Japanese anime style",
  "Add stylish black sunglasses",
  "Cyberpunk neon night city vibe",
  "Enhance sharpness, lighting and colors",
];

const DRAW_COLORS = [
  "#ffffff",
  "#111827",
  "#7c5cff",
  "#ff4d6d",
  "#22c55e",
  "#facc15",
  "#38bdf8",
];

function getNormalizedPoint(
  e: React.PointerEvent<HTMLElement>,
  el: HTMLElement
): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
  const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
  return { x, y };
}

export default function ImageEditorModal({
  src,
  disabled,
  onClose,
  onAiEdit,
  onUseInChat,
}: {
  src: string;
  disabled?: boolean;
  onClose: () => void;
  onAiEdit: (params: {
    prompt: string;
    sourceImage: string;
    maskImage?: string | null;
    aspectRatio: AspectOption;
  }) => void;
  onUseInChat: (editedDataUrl: string) => void;
}) {
  const [workingSrc, setWorkingSrc] = useState(src);
  const [activeTab, setActiveTab] = useState<EditTab>("ai");
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 1024, h: 1024 });
  const [canExportPixels, setCanExportPixels] = useState(true);
  const [exportError, setExportError] = useState("");

  // AI Edit state
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiAspect, setAiAspect] = useState<AspectOption>("auto");
  const [maskBrushActive, setMaskBrushActive] = useState(false);
  const [maskBrushSize, setMaskBrushSize] = useState(34);
  const [maskStrokes, setMaskStrokes] = useState<Stroke[]>([]);

  // Adjustments & Transform state
  const [activePreset, setActivePreset] = useState("original");
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturate, setSaturate] = useState(100);
  const [sepia, setSepia] = useState(0);
  const [grayscale, setGrayscale] = useState(0);
  const [blur, setBlur] = useState(0);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);

  // Draw & Text state
  const [drawColor, setDrawColor] = useState("#7c5cff");
  const [drawSize, setDrawSize] = useState(12);
  const [drawStrokes, setDrawStrokes] = useState<Stroke[]>([]);
  const [textInput, setTextInput] = useState("");
  const [textColor, setTextColor] = useState("#ffffff");
  const [textSize, setTextSize] = useState(46);
  const [textPos, setTextPos] = useState<TextPosition>("bottom");
  const [textOverlays, setTextOverlays] = useState<TextOverlay[]>([]);

  // Crop state
  const [cropPreset, setCropPreset] = useState<CropPreset>("free");
  const [cropBox, setCropBox] = useState<CropBox>({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });

  const loadedImgRef = useRef<HTMLImageElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);

  const activeStrokeRef = useRef<{ kind: "draw" | "mask"; stroke: Stroke } | null>(null);
  const cropDragRef = useRef<{
    mode: "move" | "nw" | "se";
    startX: number;
    startY: number;
    orig: CropBox;
  } | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Load working image with CORS support for pixel export
  useEffect(() => {
    let cancelled = false;

    const tryLoad = (useCors: boolean) => {
      const img = new Image();
      if (useCors && !workingSrc.startsWith("data:") && !workingSrc.startsWith("blob:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => {
        if (cancelled) return;
        loadedImgRef.current = img;
        setExportError("");
        setImgSize({
          w: img.naturalWidth || 1024,
          h: img.naturalHeight || 1024,
        });
        setCanExportPixels(useCors || workingSrc.startsWith("data:") || workingSrc.startsWith("blob:"));
      };
      img.onerror = () => {
        if (cancelled) return;
        if (useCors) {
          tryLoad(false);
        } else {
          setExportError("Could not load image preview.");
        }
      };
      img.src = workingSrc;
    };

    tryLoad(true);
    return () => {
      cancelled = true;
    };
  }, [workingSrc]);

  const drawCompositeToCanvas = useCallback(
    (
      canvas: HTMLCanvasElement,
      includeOverlays: boolean,
      maxDimension = 1280
    ) => {
      const img = loadedImgRef.current;
      if (!img) return false;

      const srcW = img.naturalWidth || imgSize.w;
      const srcH = img.naturalHeight || imgSize.h;
      const rotated = rotation % 180 !== 0;
      const baseW = rotated ? srcH : srcW;
      const baseH = rotated ? srcW : srcH;

      const scale = Math.min(1, maxDimension / Math.max(baseW, baseH));
      const outW = Math.max(1, Math.round(baseW * scale));
      const outH = Math.max(1, Math.round(baseH * scale));

      canvas.width = outW;
      canvas.height = outH;

      const ctx = canvas.getContext("2d");
      if (!ctx) return false;

      ctx.clearRect(0, 0, outW, outH);
      ctx.save();
      ctx.filter = [
        `brightness(${brightness}%)`,
        `contrast(${contrast}%)`,
        `saturate(${saturate}%)`,
        `sepia(${sepia}%)`,
        `grayscale(${grayscale}%)`,
        blur > 0 ? `blur(${blur}px)` : "",
      ]
        .filter(Boolean)
        .join(" ");

      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

      const drawW = rotated ? outH : outW;
      const drawH = rotated ? outW : outH;
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      if (includeOverlays) {
        const minSide = Math.min(outW, outH);
        for (const stroke of drawStrokes) {
          if (stroke.points.length === 0) continue;
          ctx.save();
          ctx.strokeStyle = stroke.color;
          ctx.fillStyle = stroke.color;
          ctx.lineWidth = Math.max(1.5, (stroke.size / 1000) * minSide);
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          if (stroke.points.length === 1) {
            ctx.beginPath();
            ctx.arc(
              stroke.points[0].x * outW,
              stroke.points[0].y * outH,
              ctx.lineWidth / 2,
              0,
              Math.PI * 2
            );
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(stroke.points[0].x * outW, stroke.points[0].y * outH);
            for (let i = 1; i < stroke.points.length; i++) {
              ctx.lineTo(stroke.points[i].x * outW, stroke.points[i].y * outH);
            }
            ctx.stroke();
          }
          ctx.restore();
        }

        for (const item of textOverlays) {
          ctx.save();
          const px = Math.max(16, Math.round((item.size / 1000) * minSide));
          ctx.font = `700 ${px}px system-ui, -apple-system, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const yPos =
            item.position === "top"
              ? outH * 0.12
              : item.position === "center"
                ? outH * 0.5
                : outH * 0.88;
          ctx.lineWidth = Math.max(3, px * 0.14);
          ctx.strokeStyle = "rgba(0,0,0,0.72)";
          ctx.strokeText(item.text, outW / 2, yPos, outW * 0.9);
          ctx.fillStyle = item.color;
          ctx.fillText(item.text, outW / 2, yPos, outW * 0.9);
          ctx.restore();
        }
      }

      return true;
    },
    [
      imgSize.w,
      imgSize.h,
      rotation,
      brightness,
      contrast,
      saturate,
      sepia,
      grayscale,
      blur,
      flipH,
      flipV,
      drawStrokes,
      textOverlays,
    ]
  );

  // Redraw preview & mask overlay canvases whenever state changes
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !loadedImgRef.current) return;
    drawCompositeToCanvas(canvas, true, 900);

    const overlay = overlayCanvasRef.current;
    if (overlay) {
      overlay.width = canvas.width;
      overlay.height = canvas.height;
      const octx = overlay.getContext("2d");
      if (octx) {
        octx.clearRect(0, 0, overlay.width, overlay.height);
        if (activeTab === "ai" && maskStrokes.length > 0) {
          const minSide = Math.min(overlay.width, overlay.height);
          for (const stroke of maskStrokes) {
            if (stroke.points.length === 0) continue;
            octx.save();
            octx.strokeStyle = "rgba(168, 85, 247, 0.58)";
            octx.fillStyle = "rgba(168, 85, 247, 0.58)";
            octx.lineWidth = Math.max(4, (stroke.size / 1000) * minSide);
            octx.lineCap = "round";
            octx.lineJoin = "round";
            if (stroke.points.length === 1) {
              octx.beginPath();
              octx.arc(
                stroke.points[0].x * overlay.width,
                stroke.points[0].y * overlay.height,
                octx.lineWidth / 2,
                0,
                Math.PI * 2
              );
              octx.fill();
            } else {
              octx.beginPath();
              octx.moveTo(
                stroke.points[0].x * overlay.width,
                stroke.points[0].y * overlay.height
              );
              for (let i = 1; i < stroke.points.length; i++) {
                octx.lineTo(
                  stroke.points[i].x * overlay.width,
                  stroke.points[i].y * overlay.height
                );
              }
              octx.stroke();
            }
            octx.restore();
          }
        }
      }
    }
  }, [drawCompositeToCanvas, activeTab, maskStrokes, imgSize]);

  function applyPreset(preset: FilterPreset) {
    setActivePreset(preset.id);
    setBrightness(preset.brightness);
    setContrast(preset.contrast);
    setSaturate(preset.saturate);
    setSepia(preset.sepia);
    setGrayscale(preset.grayscale);
  }

  function resetAdjustments() {
    applyPreset(FILTER_PRESETS[0]);
    setBlur(0);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
  }

  function resetAllToOriginal() {
    setWorkingSrc(src);
    resetAdjustments();
    setDrawStrokes([]);
    setTextOverlays([]);
    setMaskStrokes([]);
    setCropBox({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
    setExportError("");
  }

  function hasManualEdits(): boolean {
    return (
      workingSrc !== src ||
      brightness !== 100 ||
      contrast !== 100 ||
      saturate !== 100 ||
      sepia !== 0 ||
      grayscale !== 0 ||
      blur !== 0 ||
      rotation !== 0 ||
      flipH ||
      flipV ||
      drawStrokes.length > 0 ||
      textOverlays.length > 0
    );
  }

  function exportEditedDataUrl(maxDim = 1280): string | null {
    if (!canExportPixels) {
      setExportError("Browser blocked pixel export for this remote image. You can still use AI Edit directly!");
      return null;
    }
    const offscreen = document.createElement("canvas");
    if (!drawCompositeToCanvas(offscreen, true, maxDim)) return null;
    try {
      return offscreen.toDataURL("image/png");
    } catch {
      setExportError("Browser blocked pixel export for this image. Try AI Edit directly!");
      return null;
    }
  }

  function exportMaskDataUrl(): string | null {
    if (maskStrokes.length === 0) return null;
    const preview = previewCanvasRef.current;
    const w = preview?.width || 1024;
    const h = preview?.height || 1024;
    const minSide = Math.min(w, h);

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = w;
    maskCanvas.height = h;
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    for (const stroke of maskStrokes) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = "#ffffff";
      ctx.fillStyle = "#ffffff";
      ctx.lineWidth = Math.max(4, (stroke.size / 1000) * minSide);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(
          stroke.points[0].x * w,
          stroke.points[0].y * h,
          ctx.lineWidth / 2,
          0,
          Math.PI * 2
        );
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * w, stroke.points[0].y * h);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
        }
        ctx.stroke();
      }
    }
    return maskCanvas.toDataURL("image/png");
  }

  function handleDownload() {
    const dataUrl = exportEditedDataUrl(1536);
    if (!dataUrl) return;
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `astrion-edited-${Date.now()}.png`;
    link.click();
  }

  function handleUseInChat() {
    const dataUrl = exportEditedDataUrl(1024);
    if (!dataUrl) return;
    onUseInChat(dataUrl);
  }

  function handleApplyCrop() {
    if (!canExportPixels) {
      setExportError("Crop is unavailable for this CORS-restricted remote image.");
      return;
    }
    const offscreen = document.createElement("canvas");
    if (!drawCompositeToCanvas(offscreen, true, 1600)) return;
    const sx = Math.max(0, Math.round(cropBox.x * offscreen.width));
    const sy = Math.max(0, Math.round(cropBox.y * offscreen.height));
    const sw = Math.max(16, Math.round(cropBox.w * offscreen.width));
    const sh = Math.max(16, Math.round(cropBox.h * offscreen.height));

    const cropped = document.createElement("canvas");
    cropped.width = sw;
    cropped.height = sh;
    const cctx = cropped.getContext("2d");
    if (!cctx) return;
    cctx.drawImage(offscreen, sx, sy, sw, sh, 0, 0, sw, sh);

    try {
      const nextUrl = cropped.toDataURL("image/png");
      setWorkingSrc(nextUrl);
      resetAdjustments();
      setDrawStrokes([]);
      setTextOverlays([]);
      setMaskStrokes([]);
      setCropBox({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
      setActiveTab("adjust");
    } catch {
      setExportError("Could not crop this image.");
    }
  }

  function selectCropPreset(preset: CropPreset) {
    setCropPreset(preset);
    if (preset === "free") {
      setCropBox({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
      return;
    }
    const [rw, rh] = preset.split(":").map(Number);
    const canvas = previewCanvasRef.current;
    const aspectCanvas = canvas ? canvas.width / Math.max(1, canvas.height) : 1;
    const targetNormRatio = rw / rh / aspectCanvas;

    let w = 0.82;
    let h = w / targetNormRatio;
    if (h > 0.86) {
      h = 0.86;
      w = h * targetNormRatio;
    }
    setCropBox({
      x: (1 - w) / 2,
      y: (1 - h) / 2,
      w,
      h,
    });
  }

  function handleSubmitAiEdit() {
    const prompt = aiPrompt.trim();
    if (!prompt || disabled) return;

    let sourceToSend = workingSrc;
    if (hasManualEdits() && canExportPixels) {
      const exported = exportEditedDataUrl(1024);
      if (exported) sourceToSend = exported;
    }

    const maskDataUrl = maskStrokes.length > 0 ? exportMaskDataUrl() : null;
    onAiEdit({
      prompt,
      sourceImage: sourceToSend,
      maskImage: maskDataUrl,
      aspectRatio: aiAspect,
    });
  }

  // Pointer handlers for drawing / masking
  const interactiveDrawing =
    (activeTab === "draw") || (activeTab === "ai" && maskBrushActive);

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!interactiveDrawing || !overlayCanvasRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e, overlayCanvasRef.current);
    const kind = activeTab === "ai" ? "mask" : "draw";
    const stroke: Stroke = {
      points: [pt],
      color: kind === "mask" ? "#a855f7" : drawColor,
      size: kind === "mask" ? maskBrushSize : drawSize,
    };
    activeStrokeRef.current = { kind, stroke };
    if (kind === "mask") {
      setMaskStrokes((prev) => [...prev, stroke]);
    } else {
      setDrawStrokes((prev) => [...prev, stroke]);
    }
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!activeStrokeRef.current || !overlayCanvasRef.current) return;
    const pt = getNormalizedPoint(e, overlayCanvasRef.current);
    const { kind } = activeStrokeRef.current;
    const updater = (prev: Stroke[]) => {
      if (prev.length === 0) return prev;
      const next = [...prev];
      const last = next[next.length - 1];
      next[next.length - 1] = { ...last, points: [...last.points, pt] };
      return next;
    };
    if (kind === "mask") setMaskStrokes(updater);
    else setDrawStrokes(updater);
  }

  function handleCanvasPointerUp() {
    activeStrokeRef.current = null;
  }

  // Crop drag handlers
  function startCropDrag(
    e: React.PointerEvent<HTMLElement>,
    mode: "move" | "nw" | "se"
  ) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cropDragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...cropBox },
    };
  }

  function moveCropDrag(e: React.PointerEvent<HTMLElement>) {
    if (!cropDragRef.current || !stageBoxRef.current) return;
    const rect = stageBoxRef.current.getBoundingClientRect();
    const dx = (e.clientX - cropDragRef.current.startX) / Math.max(1, rect.width);
    const dy = (e.clientY - cropDragRef.current.startY) / Math.max(1, rect.height);
    const o = cropDragRef.current.orig;
    const minSize = 0.12;

    if (cropDragRef.current.mode === "move") {
      setCropBox({
        x: Math.min(1 - o.w, Math.max(0, o.x + dx)),
        y: Math.min(1 - o.h, Math.max(0, o.y + dy)),
        w: o.w,
        h: o.h,
      });
    } else if (cropDragRef.current.mode === "se") {
      setCropBox({
        ...o,
        w: Math.min(1 - o.x, Math.max(minSize, o.w + dx)),
        h: Math.min(1 - o.y, Math.max(minSize, o.h + dy)),
      });
    } else if (cropDragRef.current.mode === "nw") {
      const nextX = Math.min(o.x + o.w - minSize, Math.max(0, o.x + dx));
      const nextY = Math.min(o.y + o.h - minSize, Math.max(0, o.y + dy));
      setCropBox({
        x: nextX,
        y: nextY,
        w: o.w + (o.x - nextX),
        h: o.h + (o.y - nextY),
      });
    }
  }

  function endCropDrag() {
    cropDragRef.current = null;
  }

  return (
    <div
      className="lightbox-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Astrion Image Editor Studio"
    >
      <div className="editor-modal" onClick={(e) => e.stopPropagation()}>
        <header className="editor-modal-header">
          <div className="editor-modal-title">
            <span className="editor-badge">🪄 IMAGE STUDIO</span>
            <span>Edit with AI or Studio Tools</span>
          </div>
          <div className="editor-header-actions">
            <button
              type="button"
              className="editor-ghost-btn"
              onClick={resetAllToOriginal}
              title="Reset all changes"
            >
              ↺ Reset
            </button>
            <button
              type="button"
              className="editor-close-btn"
              onClick={onClose}
              aria-label="Close editor"
            >
              ×
            </button>
          </div>
        </header>

        <div className="editor-modal-body">
          <div className="editor-canvas-pane">
            <div className="editor-stage" ref={stageBoxRef}>
              <canvas ref={previewCanvasRef} className="editor-canvas" />
              <canvas
                ref={overlayCanvasRef}
                className={`editor-overlay-canvas ${
                  interactiveDrawing ? "drawing-cursor" : ""
                }`}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
              />

              {activeTab === "crop" && (
                <div
                  className="editor-crop-layer"
                  onPointerMove={moveCropDrag}
                  onPointerUp={endCropDrag}
                  onPointerCancel={endCropDrag}
                >
                  <div
                    className="editor-crop-box"
                    style={{
                      left: `${cropBox.x * 100}%`,
                      top: `${cropBox.y * 100}%`,
                      width: `${cropBox.w * 100}%`,
                      height: `${cropBox.h * 100}%`,
                    }}
                    onPointerDown={(e) => startCropDrag(e, "move")}
                  >
                    <span
                      className="editor-crop-handle nw"
                      onPointerDown={(e) => startCropDrag(e, "nw")}
                    />
                    <span
                      className="editor-crop-handle se"
                      onPointerDown={(e) => startCropDrag(e, "se")}
                    />
                  </div>
                </div>
              )}
            </div>

            {exportError && <div className="editor-warn">{exportError}</div>}
          </div>

          <aside className="editor-sidebar">
            <div className="editor-tabs" role="tablist">
              {(
                [
                  { id: "ai", label: "✨ AI Edit" },
                  { id: "adjust", label: "🎛 Adjust" },
                  { id: "crop", label: "✂️ Crop" },
                  { id: "draw", label: "🖌 Draw & Text" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`editor-tab-btn ${activeTab === tab.id ? "active" : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="editor-panel">
              {activeTab === "ai" && (
                <div className="editor-section">
                  <label className="editor-label" htmlFor="ai-edit-prompt">
                    What should AI change?
                  </label>
                  <textarea
                    id="ai-edit-prompt"
                    className="editor-textarea"
                    rows={3}
                    maxLength={2000}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="e.g. Change shirt to black leather jacket, add sunset beach background, remove text..."
                  />

                  <div className="editor-chip-grid">
                    {QUICK_AI_PROMPTS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className="editor-quick-chip"
                        onClick={() => setAiPrompt(preset)}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div className="editor-subbox">
                    <div className="editor-row-between">
                      <span className="editor-label">Optional Area Mask</span>
                      <button
                        type="button"
                        className={`editor-toggle-btn ${maskBrushActive ? "active" : ""}`}
                        onClick={() => setMaskBrushActive((v) => !v)}
                      >
                        {maskBrushActive ? "🖌 Painting ON" : "🖌 Paint Area"}
                      </button>
                    </div>
                    {maskBrushActive && (
                      <div className="editor-slider-row">
                        <span>Brush: {maskBrushSize}px</span>
                        <input
                          type="range"
                          min={12}
                          max={90}
                          value={maskBrushSize}
                          onChange={(e) => setMaskBrushSize(Number(e.target.value))}
                        />
                      </div>
                    )}
                    {maskStrokes.length > 0 && (
                      <div className="editor-mini-actions">
                        <button
                          type="button"
                          className="editor-ghost-btn"
                          onClick={() => setMaskStrokes((s) => s.slice(0, -1))}
                        >
                          Undo Mask
                        </button>
                        <button
                          type="button"
                          className="editor-ghost-btn"
                          onClick={() => setMaskStrokes([])}
                        >
                          Clear Mask
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="editor-subbox">
                    <span className="editor-label">Output Ratio</span>
                    <div className="editor-ratio-row">
                      {(["auto", "1:1", "16:9", "9:16", "4:3", "3:4"] as const).map(
                        (r) => (
                          <button
                            key={r}
                            type="button"
                            className={`mini-ratio-btn ${aiAspect === r ? "active" : ""}`}
                            onClick={() => setAiAspect(r)}
                          >
                            {r === "auto" ? "Auto" : r}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="editor-primary-btn"
                    disabled={!aiPrompt.trim() || disabled}
                    onClick={handleSubmitAiEdit}
                  >
                    ✨ Apply AI Edit
                  </button>
                </div>
              )}

              {activeTab === "adjust" && (
                <div className="editor-section">
                  <span className="editor-label">Filter Presets</span>
                  <div className="editor-preset-grid">
                    {FILTER_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`editor-quick-chip ${
                          activePreset === preset.id ? "active" : ""
                        }`}
                        onClick={() => applyPreset(preset)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="editor-sliders">
                    <div className="editor-slider-row">
                      <span>Brightness ({brightness}%)</span>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        value={brightness}
                        onChange={(e) => {
                          setActivePreset("custom");
                          setBrightness(Number(e.target.value));
                        }}
                      />
                    </div>
                    <div className="editor-slider-row">
                      <span>Contrast ({contrast}%)</span>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        value={contrast}
                        onChange={(e) => {
                          setActivePreset("custom");
                          setContrast(Number(e.target.value));
                        }}
                      />
                    </div>
                    <div className="editor-slider-row">
                      <span>Saturation ({saturate}%)</span>
                      <input
                        type="range"
                        min={0}
                        max={200}
                        value={saturate}
                        onChange={(e) => {
                          setActivePreset("custom");
                          setSaturate(Number(e.target.value));
                        }}
                      />
                    </div>
                    <div className="editor-slider-row">
                      <span>Blur ({blur}px)</span>
                      <input
                        type="range"
                        min={0}
                        max={6}
                        step={0.5}
                        value={blur}
                        onChange={(e) => setBlur(Number(e.target.value))}
                      />
                    </div>
                  </div>

                  <span className="editor-label">Rotate &amp; Flip</span>
                  <div className="editor-mini-actions">
                    <button
                      type="button"
                      className="editor-ghost-btn"
                      onClick={() => setRotation((r) => (r + 270) % 360)}
                    >
                      ↺ 90°
                    </button>
                    <button
                      type="button"
                      className="editor-ghost-btn"
                      onClick={() => setRotation((r) => (r + 90) % 360)}
                    >
                      ↻ 90°
                    </button>
                    <button
                      type="button"
                      className="editor-ghost-btn"
                      onClick={() => setFlipH((v) => !v)}
                    >
                      ⇄ Flip H
                    </button>
                    <button
                      type="button"
                      className="editor-ghost-btn"
                      onClick={() => setFlipV((v) => !v)}
                    >
                      ⇅ Flip V
                    </button>
                  </div>
                </div>
              )}

              {activeTab === "crop" && (
                <div className="editor-section">
                  <span className="editor-label">Crop Aspect Ratio</span>
                  <div className="editor-ratio-row">
                    {(["free", "1:1", "16:9", "9:16", "4:3", "3:4"] as const).map(
                      (p) => (
                        <button
                          key={p}
                          type="button"
                          className={`mini-ratio-btn ${cropPreset === p ? "active" : ""}`}
                          onClick={() => selectCropPreset(p)}
                        >
                          {p === "free" ? "Free" : p}
                        </button>
                      )
                    )}
                  </div>
                  <p className="editor-hint">
                    Drag inside the box to move it, or drag the top-left / bottom-right corners to resize.
                  </p>
                  <button
                    type="button"
                    className="editor-primary-btn"
                    onClick={handleApplyCrop}
                  >
                    ✓ Apply Crop
                  </button>
                </div>
              )}

              {activeTab === "draw" && (
                <div className="editor-section">
                  <span className="editor-label">Freehand Brush (draw directly on image)</span>
                  <div className="editor-color-row">
                    {DRAW_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`editor-swatch ${drawColor === c ? "active" : ""}`}
                        style={{ backgroundColor: c }}
                        onClick={() => setDrawColor(c)}
                        aria-label={`Select color ${c}`}
                      />
                    ))}
                  </div>
                  <div className="editor-slider-row">
                    <span>Brush Size ({drawSize}px)</span>
                    <input
                      type="range"
                      min={2}
                      max={40}
                      value={drawSize}
                      onChange={(e) => setDrawSize(Number(e.target.value))}
                    />
                  </div>
                  {drawStrokes.length > 0 && (
                    <div className="editor-mini-actions">
                      <button
                        type="button"
                        className="editor-ghost-btn"
                        onClick={() => setDrawStrokes((s) => s.slice(0, -1))}
                      >
                        Undo Brush
                      </button>
                      <button
                        type="button"
                        className="editor-ghost-btn"
                        onClick={() => setDrawStrokes([])}
                      >
                        Clear Brush
                      </button>
                    </div>
                  )}

                  <div className="editor-subbox">
                    <span className="editor-label">Add Text Caption</span>
                    <input
                      type="text"
                      className="editor-input"
                      maxLength={80}
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      placeholder="Type text to stamp..."
                    />
                    <div className="editor-color-row">
                      {DRAW_COLORS.map((c) => (
                        <button
                          key={`t-${c}`}
                          type="button"
                          className={`editor-swatch ${textColor === c ? "active" : ""}`}
                          style={{ backgroundColor: c }}
                          onClick={() => setTextColor(c)}
                          aria-label={`Select text color ${c}`}
                        />
                      ))}
                    </div>
                    <div className="editor-slider-row">
                      <span>Text Size ({textSize}px)</span>
                      <input
                        type="range"
                        min={20}
                        max={84}
                        value={textSize}
                        onChange={(e) => setTextSize(Number(e.target.value))}
                      />
                    </div>
                    <div className="editor-ratio-row">
                      {(["top", "center", "bottom"] as const).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          className={`mini-ratio-btn ${textPos === pos ? "active" : ""}`}
                          onClick={() => setTextPos(pos)}
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                    <div className="editor-mini-actions">
                      <button
                        type="button"
                        className="editor-primary-btn"
                        disabled={!textInput.trim()}
                        onClick={() => {
                          if (!textInput.trim()) return;
                          setTextOverlays((prev) => [
                            ...prev,
                            {
                              text: textInput.trim(),
                              color: textColor,
                              size: textSize,
                              position: textPos,
                            },
                          ]);
                          setTextInput("");
                        }}
                      >
                        + Stamp Text
                      </button>
                      {textOverlays.length > 0 && (
                        <button
                          type="button"
                          className="editor-ghost-btn"
                          onClick={() => setTextOverlays((prev) => prev.slice(0, -1))}
                        >
                          Undo Text
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="editor-footer">
              <button
                type="button"
                className="editor-ghost-btn"
                onClick={handleDownload}
              >
                ↓ Download PNG
              </button>
              <button
                type="button"
                className="editor-secondary-btn"
                onClick={handleUseInChat}
              >
                📎 Use in Chat
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
