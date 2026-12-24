"use client";
/* eslint-disable @next/next/no-img-element */

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import ImageEditorModal from "@/components/ImageEditorModal";
import ComplaintBox from "@/components/ComplaintBox";
import { AstrionLogo } from "@/components/AstrionLogo";
import { InstallAppButton } from "@/components/PwaInstaller";
import WebsiteCard from "@/components/WebsiteCard";
import WebsiteStudio from "@/components/WebsiteStudio";
import type {
  SavedWebsiteItem,
  WebsiteFile,
  WebsiteLanguage,
  WebsitePack,
  WebsiteTemplate,
  WebsiteTheme,
} from "@/lib/website-types";
import {
  mergeVideoClipsWithAudio,
  renderMotionVideoFromKeyframes,
} from "@/lib/motion-video";
import { isSafeCheckoutUrl, sanitizeClientUrl } from "@/lib/url-safety";
import { renderSynthBackingTrack } from "@/lib/synth-music";

type McqQuestion = {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
};

type McqQuiz = {
  title: string;
  questions: McqQuestion[];
};

type VideoScene = {
  label: string;
  camera: string;
  prompt: string;
  keyframePrompt?: string;
};

type VideoClip = {
  url: string;
  duration: number;
  label: string;
  hasEmbeddedAudio?: boolean;
};

type VideoDirectorPack = {
  title: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  totalDuration?: number;
  hook: string;
  motionPrompt: string;
  keyframePrompt?: string;
  scenes: VideoScene[];
  voiceover: string;
  spokenDialogue?: string;
  caption: string;
};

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
  mcqs?: McqQuiz;
  video?: string;
  audio?: string;
  keyframe?: string;
  keyframes?: string[];
  clips?: VideoClip[];
  videoPack?: VideoDirectorPack;
  musicPack?: MusicPack;
  websitePack?: WebsitePack;
};

type Chat = {
  id: string;
  title: string;
  updated_at: string;
  messages?: Message[];
};

const NON_IMAGE_NOUNS =
  /\b(mcq|mcqs|quiz|test|exam|video|videos|youtube|short|shorts|reel|reels|flow|veo|prompt|prompts|script|story|stories|code|coding|app|website|site|webpage|page|component|program|function|api|sql|database|javascript|typescript|python|html|css|react|nextjs|java|calculator|plan|schedule|list|ideas|idea|poem|essay|email|letter|resume|joke|comedy|song|songs|lyrics|music|gaana|gana|rap|beat|beats|melody|track|suno|chorus|summary|table|note|notes|game|bot|project|tutorial|guide|explain|difference|how|why|what|when|who|laugh|smile|sense|sure|error|bug|fix|upload|download)\b/i;

const EXPLICIT_IMAGE_WORDS =
  /\b(image|images|img|picture|pictures|pic|pics|photo|photos|fotu|wallpaper|wallpapers|poster|avatar|portrait|logo|illustration|artwork|sketch|painting|thumbnail|tasveer|tasweer|chitra|dp|art)\b/i;

const FLOWCHART_WORDS =
  /\b(flow\s*chart|flowchart|mind\s*map|mindmap|org\s*chart|hierarchy\s*(?:chart|diagram)|block\s*diagram|tree\s*diagram)\b/i;

const IMAGE_CREATION_VERBS =
  /\b(make|draw|paint|sketch|generate|create|design|show|render|give|send|bna|bnao|bnado|bna\s*do|bna\s*ka\s*do|bna\s*kar\s*do|bnakar\s*do|bana|banao|banado|bana\s*do|bana\s*ka\s*do|bana\s*kar\s*do|banakar\s*do|banaye|dikhao|dikha\s*do|chahiye|chiya|chaiya|chaye|chaiye|dedo|de\s*do|bhejo)\b/i;

const VISUAL_ACTION_START =
  /^(please\s+)?(make|draw|paint|sketch|generate|create|design|show|render|bna|bnao|bna\s+do|banao|bana\s+do|bana\s+ka\s+do|dikhao|dikha\s+do)\b/i;

const MCQ_DEFINITIONAL =
  /^(what\s+is|what\s+are|explain|define)\s+(an?\s+)?(mcqs?|quiz|multiple\s+choice)\b|\b(mcqs?|quiz)\s+(kya\s+hota|kya\s+hai|meaning)\b/i;

const NON_QUIZ_TESTS =
  /\b(speed\s+test|internet\s+test|blood\s+test|covid\s+test|pregnancy\s+test|typing\s+test|mic\s+test|sound\s+test|unit\s+test|test\s+(this|my)\s+(code|app|website|api|function|script))\b/i;

const DIRECT_VIDEO_PRO_EMAILS = new Set([
  "mihirrajwansh8@gmail.com",
  "lovenand3@gmail.com",
  "chaudharygull84@gmail.com",
]);

function getDirectTrialState(u: User | null): {
  isActive: boolean;
  used: boolean;
  expiresAt: string | null;
} {
  if (!u) return { isActive: false, used: false, expiresAt: null };
  const meta = u.app_metadata || {};
  const exp =
    typeof meta.trial_expires_at === "string" ? meta.trial_expires_at : null;
  const used = Boolean(meta.trial_used === true || meta.trial_started_at || exp);
  const ms = exp ? new Date(exp).getTime() : 0;
  const isActive = Number.isFinite(ms) && ms > Date.now();
  return { isActive, used, expiresAt: exp };
}

function formatTrialCountdown(expiresAt: string | null): string {
  if (!expiresAt) return "3 days";
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return "Expired";
  const totalHours = Math.ceil(diffMs / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0) return `${days}d ${hours}h left`;
  return `${Math.max(1, totalHours)}h left`;
}

function getDirectAstrionPlan(u: User | null): "free" | "plus" | "pro" {
  if (!u) return "free";
  const email = u.email?.toLowerCase() || "";
  if (email && DIRECT_VIDEO_PRO_EMAILS.has(email)) return "pro";
  const exp =
    typeof u.app_metadata?.video_plan_expires_at === "string"
      ? u.app_metadata.video_plan_expires_at
      : null;
  if (exp) {
    const ms = new Date(exp).getTime();
    if (!Number.isFinite(ms) || ms <= Date.now()) return "free";
  }
  const astrionPlan = String(u.app_metadata?.astrion_plan || "").toLowerCase();
  if (astrionPlan === "pro") return "pro";
  if (astrionPlan === "plus") return "plus";
  const legacyPlan = String(u.app_metadata?.video_plan || "").toLowerCase();
  if (legacyPlan === "pro") return "plus";
  return "free";
}

type SpeechRecognitionEventLike = {
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript?: string };
  }>;
};

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function isMcqIntent(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (MCQ_DEFINITIONAL.test(trimmed) || NON_QUIZ_TESTS.test(trimmed)) {
    return false;
  }
  if (
    /\b(mcqs?|mcqz|mcq's|quiz|quizzes|multiple\s+choice|mock\s+test|practice\s+test|live\s+test|online\s+test|objective\s+(questions?|test))\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (
    /\b(test\s+(me|on|about|for|from|of)|make\s+(a\s+|an\s+|me\s+a\s+|live\s+)?test|create\s+(a\s+)?test|give\s+(me\s+)?(a\s+)?test|start\s+(a\s+)?test)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (
    /\b(test|sawal|questions?)\s*(bna|bnao|bnado|bna\s+do|bna\s+ka\s+do|banao|banado|bana\s+do|bana\s+ka\s+do|bana\s+kar\s+do|lo|do|le\s+lo|de\s+do|taiyar\s+karo|chahiye|chiya|chaiya)\b/i.test(
      trimmed
    ) ||
    /\b(ka|ki|ke)\s+(live\s+|online\s+)?(test|quiz|mcq|mcqs)\b/i.test(
      trimmed
    ) ||
    /^\d{1,2}\s*(sawal|questions?)\b/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}

function isAiToolIntent(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    /^(what\s+is|what\s+are|how\s+to|how\s+does|why|when|who|explain|define|difference\s+between|fix|debug)\b/i.test(
      trimmed
    ) ||
    /\b(error|bug|exception|crash|fix\s+my)\b/i.test(trimmed)
  ) {
    return false;
  }

  const mentionsAiTool = /\bai\s*tools?\b/i.test(trimmed);
  const mentionsBuildVerb =
    /\b(build|create|make|design|develop|generate|bna|bnao|bnado|bna\s*do|bna\s*ka\s*do|bna\s*kar\s*do|bana|banao|banado|bana\s*do|bana\s*ka\s*do|bana\s*kar\s*do|banaye|chahiye|chiya|chaiya)\b/i.test(
      trimmed
    );

  return mentionsAiTool && mentionsBuildVerb;
}

function isVideoIntent(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^(what\s+is|what\s+are|explain|define|difference\s+between)\b/i.test(trimmed)) {
    return false;
  }
  // Only route to text chat if the user explicitly wants ONLY a written prompt/script (not an actual AI video).
  const explicitlyTextPromptOnly =
    /\b(only\s+prompt|sirf\s+prompt|write\s+(me\s+)?(a\s+|an\s+)?(text\s+)?(prompts?|scripts?)|prompts?\s+(likh|batao|suggest|do\s+google\s+flow\s+ke\s+liye))\b/i.test(
      trimmed
    ) && !/\b(ai\s+video|video\s+(bna|bnao|bna\s*do|bna\s*ka\s*do|banao|bana|create|generate|do|chiya|chaiya|chahiye))\b/i.test(trimmed);
  if (explicitlyTextPromptOnly) {
    return false;
  }

  // Match any natural English/Roman Urdu command asking for an AI video, Short, Reel, animation, or Google Flow clip.
  const mentionsVideoMedia =
    /\b(ai\s*videos?|videos?|vdo|shorts?|reels?|animation|animate|clip|google\s*flow)\b/i.test(
      trimmed
    );
  const mentionsVideoVerb =
    /\b(make|create|generate|render|animate|turn|give|send|build|bna|bnao|bnado|bna\s*do|bna\s*ka\s*do|bna\s*kar\s*do|bana|banao|banado|bana\s*do|bana\s*ka\s*do|bana\s*kar\s*do|banaye|do|dedo|de\s*do|dikhao|dikha\s*do|chahiye|chiya|chaiya|chaye|chaiye|jaisa|ja\s*sa|jesi)\b/i.test(
      trimmed
    );

  if (mentionsVideoMedia && (mentionsVideoVerb || /\b\d{1,2}\s*s(ec)?\b/i.test(trimmed))) {
    return true;
  }
  // Direct requests like "sheru bhai ai video", "sheru bhai ke bana kar do", "gojo fight video", or "<scene> video/reels/shorts"
  if (
    /\b(ai\s+video|video\s+of|ki\s+video|ka\s+video|no\s+prompt\s+video)\b/i.test(
      trimmed
    ) ||
    (/\b(sheru|shero)\b/i.test(trimmed) && mentionsVideoVerb) ||
    (mentionsVideoMedia &&
      !/\b(error|bug|fix|code|api|download|upload|link|format|size|compress|convert)\b/i.test(
        trimmed
      ) &&
      trimmed.split(/\s+/).length <= 35)
  ) {
    return true;
  }
  return false;
}

function isImageIntent(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    /^(how|what|why|when|who|where|which|explain|define|describe|tell\s+me\s+about|write|code|summarize|translate)\b/i.test(
      trimmed
    )
  ) {
    return false;
  }
  const isRomanUrduQuestion =
    /\b(kya\s+hai|kya\s+hota|kya\s+hote|kaisa\s+hai|kaise\s+kar|kyun|kahan\s+hai|kaun\s+hai|ke\s+bare\s+mein|samjhao|matlab\s+kya|history\s+batao)\b/i.test(
      trimmed
    );
  if (isRomanUrduQuestion && !EXPLICIT_IMAGE_WORDS.test(trimmed)) {
    return false;
  }

  // Flowchart / mindmap requests with creation intent produce crisp SVG flowcharts via /api/image.
  if (
    FLOWCHART_WORDS.test(trimmed) &&
    IMAGE_CREATION_VERBS.test(trimmed) &&
    !/\b(code|html|css|python|javascript|explain|meaning)\b/i.test(trimmed)
  ) {
    return true;
  }

  if (NON_IMAGE_NOUNS.test(trimmed)) {
    return false;
  }
  if (EXPLICIT_IMAGE_WORDS.test(trimmed)) {
    return true;
  }
  if (VISUAL_ACTION_START.test(trimmed)) {
    return true;
  }
  // Natural Roman Urdu suffix requests like "umerkot fort dikhao" or "ek sher bna ka do"
  if (
    /\b(dikhao|dikha\s*do|bna\s*do|bna\s*ka\s*do|bna\s*kar\s*do|bana\s*ka\s*do|bana\s*kar\s*do)\b/i.test(
      trimmed
    ) &&
    trimmed.split(/\s+/).length <= 12
  ) {
    return true;
  }
  return false;
}

function isImageEditIntent(text: string, hasImageContext: boolean): boolean {
  if (!hasImageContext) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (isMcqIntent(trimmed) || isVideoIntent(trimmed)) {
    return false;
  }
  const hasExplicitEditVerb =
    /\b(edit|modify|change|replace|remove|erase|delete|add|put|wear|turn\s+into|convert\s+to|restyle|retouch|enhance|upscale|blur|crop|background|bg|badlo|badal|hata|hatao|hatado|nikal|nikalo|laga\s*do|lagao|lagado|pehnado|edit\s*karo|kar\s*do|kardo|bna\s*do|bna\s*ka\s*do|bana\s*do|bana\s*ka\s*do|jaisa\s*banao|color\s*change|style\s*change)\b/i.test(
      trimmed
    );
  const isAnalysisQuestion =
    /^(what|who|why|how|when|where|explain|solve|answer|read|ocr|transcribe|summarize|describe|tell\s+me)\b/i.test(
      trimmed
    ) || /\b(kya\s+hai|kya\s+likha|samjhao|solve\s+karo)\b/i.test(trimmed);

  if (isAnalysisQuestion && !hasExplicitEditVerb) {
    return false;
  }
  return hasExplicitEditVerb;
}

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const maxSide = 1024;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.84));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function renderInlineFormatting(text: string) {
  const segments = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return segments.map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code className="inline-code" key={i}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

type AttachedDoc = {
  name: string;
  content: string;
};

function renderMarkdownText(block: string, keyPrefix: number) {
  const lines = block.split("\n");
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Parse Markdown pipe tables.
    if (
      line.trim().startsWith("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|/.test(lines[i + 1])
    ) {
      const parseRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());

      const headers = parseRow(line);
      i += 2; // Skip separator row.
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseRow(lines[i]));
        i++;
      }

      nodes.push(
        <div className="md-table-wrap" key={`${keyPrefix}-tbl-${i}`}>
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx}>{renderInlineFormatting(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>{renderInlineFormatting(row[cIdx] || "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    const key = `${keyPrefix}-${i}`;
    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      nodes.push(
        <div className={`md-heading md-h${level}`} key={key}>
          {renderInlineFormatting(headingMatch[2])}
        </div>
      );
      i++;
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      nodes.push(
        <blockquote className="md-quote" key={key}>
          {renderInlineFormatting(quoteMatch[1])}
        </blockquote>
      );
      i++;
      continue;
    }

    const numMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (numMatch) {
      nodes.push(
        <div className="md-list-item" key={key}>
          <span className="md-num">{numMatch[2]}.</span>
          <span>{renderInlineFormatting(numMatch[3])}</span>
        </div>
      );
      i++;
      continue;
    }

    const bulletMatch = line.match(/^(\s*)[*-]\s+(.*)$/);
    if (bulletMatch) {
      nodes.push(
        <div className="md-list-item" key={key}>
          <span className="md-bullet">•</span>
          <span>{renderInlineFormatting(bulletMatch[2])}</span>
        </div>
      );
      i++;
      continue;
    }

    if (!line.trim()) {
      nodes.push(<div className="md-spacer" key={key} />);
      i++;
      continue;
    }

    nodes.push(
      <div className="md-line" key={key}>
        {renderInlineFormatting(line)}
      </div>
    );
    i++;
  }

  return nodes;
}

function FormattedMessage({ content }: { content: string }) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const blocks = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="message-content">
      {blocks.map((block, index) => {
        if (
          block.startsWith("```") &&
          block.endsWith("```") &&
          block.length >= 6
        ) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf("\n");
          const lang =
            firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : "";
          const code =
            firstNewline >= 0
              ? inner.slice(firstNewline + 1).replace(/\n$/, "")
              : inner;

          return (
            <div className="code-block" key={index}>
              <div className="code-header">
                <span>{lang || "code"}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(code);
                    setCopiedIndex(index);
                    setTimeout(() => setCopiedIndex(null), 1500);
                  }}
                >
                  {copiedIndex === index ? "Copied ✓" : "Copy"}
                </button>
              </div>
              <pre>
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        return (
          <Fragment key={index}>{renderMarkdownText(block, index)}</Fragment>
        );
      })}
    </div>
  );
}

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function McqQuizCard({
  quiz,
  onMore,
  disabled,
}: {
  quiz: McqQuiz;
  onMore?: () => void;
  disabled?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [elapsed, setElapsed] = useState(0);
  const [wrongOnly, setWrongOnly] = useState(false);
  const total = quiz.questions.length;
  const answeredCount = Object.keys(answers).length;
  const isComplete = total > 0 && answeredCount === total;
  const correctCount = quiz.questions.reduce(
    (acc, q, idx) => (answers[idx] === q.correctIndex ? acc + 1 : acc),
    0
  );
  const wrongCount = answeredCount - correctCount;
  const labels = ["A", "B", "C", "D"];
  const progressPct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

  useEffect(() => {
    if (answeredCount === 0 || isComplete) return;
    const timer = setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [answeredCount, isComplete]);

  return (
    <div className="mcq-card">
      <div className="mcq-header">
        <div>
          <span className="mcq-tag">LIVE MCQS TEST · {answeredCount}/{total} ANSWERED</span>
          <h3>{quiz.title}</h3>
        </div>
        <div className="mcq-header-badges">
          <div className="mcq-timer">⏱ {formatDuration(elapsed)}</div>
          <div className="mcq-score">
            Score: <strong>{correctCount}</strong> / {total}
          </div>
        </div>
      </div>

      <div className="mcq-progress-track" aria-hidden="true">
        <div
          className="mcq-progress-fill"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="mcq-questions">
        {quiz.questions.map((q, qIdx) => {
          const picked = answers[qIdx];
          const hasPicked = picked !== undefined;
          if (wrongOnly && (!hasPicked || picked === q.correctIndex)) {
            return null;
          }
          return (
            <div className="mcq-question-item" key={qIdx}>
              <div className="mcq-q-title">
                <span>Q{qIdx + 1}.</span> {q.question}
              </div>
              <div className="mcq-options">
                {q.options.map((opt, oIdx) => {
                  let cls = "mcq-option";
                  if (hasPicked) {
                    if (oIdx === q.correctIndex) cls += " correct";
                    else if (oIdx === picked) cls += " wrong";
                  }
                  return (
                    <button
                      key={oIdx}
                      type="button"
                      className={cls}
                      disabled={hasPicked}
                      onClick={() =>
                        setAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                      }
                    >
                      <span className="mcq-opt-key">{labels[oIdx] || oIdx + 1}</span>
                      <span className="mcq-opt-text">{opt}</span>
                      {hasPicked && oIdx === q.correctIndex && (
                        <span className="mcq-opt-mark">✓</span>
                      )}
                      {hasPicked && oIdx === picked && oIdx !== q.correctIndex && (
                        <span className="mcq-opt-mark">✕</span>
                      )}
                    </button>
                  );
                })}
              </div>
              {hasPicked && q.explanation && (
                <div className="mcq-explanation">
                  <strong>
                    {picked === q.correctIndex ? "✓ Correct:" : "✕ Explanation:"}
                  </strong>{" "}
                  {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mcq-footer">
        <span>
          {isComplete ? (
            <>
              Final Result: <strong>{correctCount}/{total}</strong> (
              {Math.round((correctCount / total) * 100)}%) in{" "}
              {formatDuration(elapsed)}
            </>
          ) : (
            `Tap any option A–D for instant answer & live score`
          )}
        </span>
        <div className="mcq-footer-actions">
          {wrongCount > 0 && (
            <button
              type="button"
              className={`admin-mini-btn ${wrongOnly ? "active" : ""}`}
              onClick={() => setWrongOnly((v) => !v)}
            >
              {wrongOnly ? "Show All" : `Review Wrong (${wrongCount})`}
            </button>
          )}
          {answeredCount > 0 && (
            <button
              type="button"
              className="admin-mini-btn"
              onClick={() => {
                setAnswers({});
                setElapsed(0);
                setWrongOnly(false);
              }}
            >
              ↻ Retake
            </button>
          )}
          {onMore && (
            <button
              type="button"
              className="admin-mini-btn"
              disabled={disabled}
              onClick={onMore}
            >
              ＋ 5 More MCQs
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneratedImageCard({
  src,
  alt,
  index,
  onZoom,
  onEdit,
  onRegenerate,
  onAnimate,
  disabled,
}: {
  src: string;
  alt: string;
  index: number;
  onZoom: (url: string) => void;
  onEdit?: () => void;
  onRegenerate?: () => void;
  onAnimate?: () => void;
  disabled?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="image-fallback-note">
        Image provider busy right now. Try regenerating in a moment.
      </div>
    );
  }

  return (
    <div className="generated-image-wrap">
      <img
        src={sanitizeClientUrl(src, { allowSvgDataUrl: true })}
        alt={alt}
        className="generated-image clickable-image"
        onClick={() => onZoom(sanitizeClientUrl(src, { allowSvgDataUrl: true }))}
        onError={() => setFailed(true)}
      />
      <div className="image-card-actions">
        <a
          href={sanitizeClientUrl(src, { allowSvgDataUrl: true })}
          download={`astrion-image-${index + 1}.${src.includes(".svg") || src.startsWith("data:image/svg+xml") ? "svg" : "png"}`}
          target="_blank"
          rel="noopener noreferrer"
          className="download-image-btn"
        >
          ↓ Download Image
        </a>
        {onEdit && (
          <button
            type="button"
            className="download-image-btn"
            disabled={disabled}
            onClick={onEdit}
          >
            🪄 Edit
          </button>
        )}
        {onAnimate && (
          <button
            type="button"
            className="download-image-btn"
            disabled={disabled}
            onClick={onAnimate}
          >
            🎬 Animate
          </button>
        )}
        {onRegenerate && (
          <button
            type="button"
            className="download-image-btn"
            disabled={disabled}
            onClick={onRegenerate}
          >
            ↻ Regenerate
          </button>
        )}
      </div>
    </div>
  );
}

function GeneratedVideoCard({
  video,
  audio,
  keyframe,
  keyframes,
  clips,
  pack,
  index,
  onRegenerate,
  disabled,
}: {
  video?: string;
  audio?: string;
  keyframe?: string;
  keyframes?: string[];
  clips?: VideoClip[];
  pack?: VideoDirectorPack;
  index: number;
  onRegenerate?: () => void;
  disabled?: boolean;
}) {
  const effectiveClips: VideoClip[] = useMemo(() => {
    if (Array.isArray(clips) && clips.length > 0) return clips;
    if (video) {
      return [
        {
          url: video,
          duration: pack?.totalDuration || 5,
          label: `${pack?.totalDuration || 5}s Video`,
        },
      ];
    }
    return [];
  }, [clips, video, pack?.totalDuration]);

  const allKeyframes = useMemo(() => {
    if (Array.isArray(keyframes) && keyframes.length > 0) return keyframes;
    return keyframe ? [keyframe] : [];
  }, [keyframes, keyframe]);

  const [activeClipIndex, setActiveClipIndex] = useState(0);
  const [localMotionClip, setLocalMotionClip] = useState<VideoClip | null>(null);
  const [renderingMotion, setRenderingMotion] = useState(false);
  const [mergingFull, setMergingFull] = useState(false);
  const [showPack, setShowPack] = useState(false);
  const [copiedScene, setCopiedScene] = useState<string | null>(null);
  const [voiceMuted, setVoiceMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const mergedClips = useMemo(() => {
    if (localMotionClip) return [localMotionClip];
    if (effectiveClips.length > 0) return effectiveClips;
    return [];
  }, [effectiveClips, localMotionClip]);

  const safeIdx =
    mergedClips.length > 0
      ? Math.min(activeClipIndex, mergedClips.length - 1)
      : 0;
  const activeClip = mergedClips[safeIdx];
  const totalSec = mergedClips.reduce((acc, c) => acc + c.duration, 0);
  const usesEmbeddedAudio = Boolean(activeClip?.hasEmbeddedAudio);
  const spokenFallbackText = useMemo(() => {
    const raw = pack?.spokenDialogue || pack?.voiceover || "";
    return raw
      .replace(/\[[^\]]*\]/g, "")
      .replace(/^(VO|Voiceover)\s*[:\-]\s*/i, "")
      .replace(/^["']|["']$/g, "")
      .trim();
  }, [pack?.spokenDialogue, pack?.voiceover]);
  const hasVoiceOption = Boolean(audio || spokenFallbackText);

  useEffect(() => {
    const el = audioRef.current;
    if (!audio || !activeClip || !el || usesEmbeddedAudio) return;
    el.currentTime = 0;
    el.play()
      .then(() => {
        setVoiceMuted(false);
      })
      .catch(() => {
        setVoiceMuted(true);
      });
  }, [audio, activeClip, usesEmbeddedAudio]);

  function toggleVoiceover() {
    const el = audioRef.current;
    const vid = videoRef.current;
    if (voiceMuted) {
      setVoiceMuted(false);
      if (vid) {
        if (usesEmbeddedAudio) vid.muted = false;
        if (vid.paused) void vid.play().catch(() => null);
      }
      if (usesEmbeddedAudio) return;
      if (el && audio) {
        el.currentTime = 0;
        void el.play().catch(() => null);
      } else if (
        typeof window !== "undefined" &&
        "speechSynthesis" in window &&
        spokenFallbackText
      ) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(spokenFallbackText);
        utter.lang = /[\u0900-\u097F]/.test(spokenFallbackText)
          ? "hi-IN"
          : "en-US";
        utter.onend = () => setVoiceMuted(true);
        utter.onerror = () => setVoiceMuted(true);
        window.speechSynthesis.speak(utter);
      }
    } else {
      setVoiceMuted(true);
      if (vid && usesEmbeddedAudio) vid.muted = true;
      if (el) el.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    }
  }

  return (
    <div className="generated-video-wrap">
      {activeClip ? (
        <div className="multi-video-player">
          <div className="video-stage-wrap">
            <video
              ref={videoRef}
              key={`${safeIdx}-${activeClip.url.slice(-24)}`}
              src={activeClip.url}
              controls
              autoPlay
              loop={mergedClips.length === 1}
              muted={!usesEmbeddedAudio || voiceMuted}
              playsInline
              onPlay={() => {
                if (!usesEmbeddedAudio && !voiceMuted && audioRef.current) {
                  void audioRef.current.play().catch(() => null);
                }
              }}
              onPause={() => {
                if (!usesEmbeddedAudio && audioRef.current) {
                  audioRef.current.pause();
                }
              }}
              onEnded={() => {
                if (mergedClips.length > 1) {
                  setActiveClipIndex((prev) => (prev + 1) % mergedClips.length);
                }
              }}
              className="generated-video"
            />
            {hasVoiceOption && (
              <>
                {audio && <audio ref={audioRef} src={audio} preload="auto" />}
                <button
                  type="button"
                  className={`voice-overlay-btn ${!voiceMuted ? "unmuted" : ""}`}
                  onClick={toggleVoiceover}
                >
                  {voiceMuted ? "🔇 Tap for AI Voice" : "🔊 AI Voice On"}
                </button>
              </>
            )}
          </div>
          {mergedClips.length > 1 && (
            <div className="clip-timeline-bar">
              <span className="clip-timeline-total">
                Part {safeIdx + 1}/{mergedClips.length} · {totalSec}s total
              </span>
              <div className="clip-pills">
                {mergedClips.map((c, cIdx) => (
                  <button
                    key={cIdx}
                    type="button"
                    className={`clip-pill ${cIdx === safeIdx ? "active" : ""}`}
                    onClick={() => setActiveClipIndex(cIdx)}
                  >
                    Scene {cIdx + 1} ({c.duration}s)
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : allKeyframes.length > 0 && disabled ? (
        <div className="video-keyframe-preview">
          <img src={allKeyframes[0]} alt={pack?.title || "Video keyframe"} className="generated-video" />
          <span className="video-rendering-badge">🎬 Animating {pack?.totalDuration || 5}s AI Video...</span>
        </div>
      ) : allKeyframes.length > 0 ? (
        <div className="video-keyframe-preview">
          <img src={allKeyframes[0]} alt={pack?.title || "Video keyframe"} className="generated-video" />
          <span className="video-rendering-badge">
            {renderingMotion
              ? `🎬 Rendering ${pack?.totalDuration || 5}s Multi-Scene Video...`
              : `Tap ▶ Play ${pack?.totalDuration || 5}s Video`}
          </span>
        </div>
      ) : (
        <div className="image-fallback-note">
          Video GPU queue is busy right now. Tap Regenerate Video to render again.
        </div>
      )}

      <div className="image-card-actions">
        {!activeClip && allKeyframes.length > 0 && !disabled && (
          <button
            type="button"
            className="download-image-btn"
            disabled={renderingMotion}
            onClick={async () => {
              setRenderingMotion(true);
              try {
                const res = await renderMotionVideoFromKeyframes({
                  keyframes: allKeyframes,
                  aspectRatio: pack?.aspectRatio || "9:16",
                  durationSec: pack?.totalDuration || 5,
                  audioUrl: audio,
                  subtitleText: pack?.spokenDialogue || "",
                });
                if (res) {
                  setLocalMotionClip({
                    url: res.url,
                    duration: res.duration,
                    label: `${res.duration}s Full Video`,
                    hasEmbeddedAudio: res.hasAudio,
                  });
                }
              } finally {
                setRenderingMotion(false);
              }
            }}
          >
            {renderingMotion
              ? "⏳ Rendering..."
              : `▶ Play ${pack?.totalDuration || 5}s Video`}
          </button>
        )}
        {mergedClips.length > 1 && !disabled && (
          <button
            type="button"
            className="download-image-btn"
            disabled={mergingFull}
            onClick={async () => {
              setMergingFull(true);
              try {
                const res = await mergeVideoClipsWithAudio({
                  clipUrls: mergedClips.map((c) => c.url),
                  aspectRatio: pack?.aspectRatio || "9:16",
                  audioUrl: audio,
                });
                if (res) {
                  setLocalMotionClip({
                    url: res.url,
                    duration: res.duration,
                    label: `${res.duration}s Full Video`,
                    hasEmbeddedAudio: res.hasAudio,
                  });
                }
              } finally {
                setMergingFull(false);
              }
            }}
          >
            {mergingFull ? "⏳ Merging..." : `🎬 Combine Full ${totalSec}s Video`}
          </button>
        )}
        {activeClip && (
          <a
            href={sanitizeClientUrl(activeClip.url, { allowBlob: true })}
            download={`astrion-video-${index + 1}${mergedClips.length > 1 ? `-part${safeIdx + 1}` : ""}.${activeClip.url.startsWith("blob:") ? "webm" : "mp4"}`}
            target="_blank"
            rel="noopener noreferrer"
            className="download-image-btn"
          >
            ↓ Download {mergedClips.length > 1 ? `Scene ${safeIdx + 1}` : "Video"}
          </a>
        )}
        {onRegenerate && (
          <button
            type="button"
            className="download-image-btn"
            disabled={disabled}
            onClick={onRegenerate}
          >
            ↻ Regenerate Video
          </button>
        )}
        {pack && (
          <button
            type="button"
            className="download-image-btn"
            onClick={() => setShowPack((prev) => !prev)}
          >
            {showPack ? "Hide Prompts" : "🎬 Scenes & Voiceover"}
          </button>
        )}
      </div>

      {pack && showPack && (
        <div className="video-pack-card">
          <div className="video-pack-top">
            <div>
              <span className="mcq-tag">GOOGLE FLOW · VEO DIRECTOR PACK ({pack.aspectRatio})</span>
              <h4>{pack.title}</h4>
            </div>
          </div>

          <p className="video-pack-hook">
            <strong>Hook:</strong> {pack.hook}
          </p>

          <div className="video-pack-scenes">
            {pack.scenes.map((scene, sIdx) => {
              const keyId = `scene-${sIdx}`;
              return (
                <div className="video-scene-item" key={sIdx}>
                  <div className="video-scene-head">
                    <span>
                      <strong>{scene.label}</strong> · {scene.camera}
                    </span>
                    <button
                      type="button"
                      className="admin-mini-btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(scene.prompt);
                        setCopiedScene(keyId);
                        setTimeout(() => setCopiedScene(null), 1500);
                      }}
                    >
                      {copiedScene === keyId ? "Copied ✓" : "Copy Prompt"}
                    </button>
                  </div>
                  <p className="video-scene-prompt">{scene.prompt}</p>
                </div>
              );
            })}
          </div>

          <div className="video-pack-extra">
            <div>
              <strong>Voiceover &amp; SFX:</strong> {pack.voiceover}
            </div>
            <div>
              <strong>Caption &amp; Tags:</strong> {pack.caption}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GeneratedMusicCard({
  audio,
  pack,
  index,
  disabled,
  onMakeSong,
  onRemix,
  onRegenerate,
}: {
  audio?: string;
  pack: MusicPack;
  index: number;
  disabled?: boolean;
  onMakeSong: (pack: MusicPack) => void;
  onRemix: (pack: MusicPack) => void;
  onRegenerate: () => void;
}) {
  const [showLyrics, setShowLyrics] = useState(!audio);
  const [copiedLyrics, setCopiedLyrics] = useState(false);
  const [copiedTags, setCopiedTags] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [synthAudioUrl, setSynthAudioUrl] = useState<string | null>(null);
  const [synthLoading, setSynthLoading] = useState(false);

  const activeAudio = audio || synthAudioUrl || "";
  const safeAudioHref = activeAudio
    ? sanitizeClientUrl(activeAudio, { allowBlob: true })
    : "";
  const safeCover = pack.coverImage
    ? sanitizeClientUrl(pack.coverImage)
    : "";
  const isLyricsOnly = !activeAudio && pack.provider === undefined && !pack.coverImage;

  return (
    <div className="suno-card">
      <div className="suno-header">
        <div className={`suno-cover-wrap ${isPlaying ? "playing" : ""}`}>
          {safeCover && safeCover !== "#" ? (
            <img src={safeCover} alt={pack.title} className="suno-cover-img" />
          ) : (
            <div className="suno-cover-fallback">
              <span>{pack.instrumental ? "🎹" : "🎵"}</span>
            </div>
          )}
          <div className="suno-eq-bars" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
        </div>

        <div className="suno-meta">
          <div className="suno-badge-row">
            <span className="mcq-tag">
              {activeAudio ? "🎵 MUSIC STUDIO · SONG" : "✍ MUSIC STUDIO · LYRICS"}
            </span>
            <span className="suno-tag-pill">{pack.genre}</span>
            <span className="suno-tag-pill">{pack.bpm} BPM</span>
            <span className="suno-tag-pill">{pack.language}</span>
          </div>
          <h4 className="suno-title">{pack.title}</h4>
          <p className="suno-style-tags">{pack.styleTags}</p>
        </div>
      </div>

      {safeAudioHref && safeAudioHref !== "#" ? (
        <div className="suno-player-wrap">
          <audio
            controls
            preload="metadata"
            src={safeAudioHref}
            className="suno-audio-el"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
          />
        </div>
      ) : !isLyricsOnly ? (
        <div className="suno-fallback-box">
          <span>
            Cloud vocal/music GPUs are queued right now — render an instant
            backing beat or retry AI vocals:
          </span>
          <button
            type="button"
            className="download-image-btn"
            disabled={synthLoading}
            onClick={async () => {
              setSynthLoading(true);
              try {
                const url = await renderSynthBackingTrack({
                  bpm: pack.bpm,
                  mood: pack.mood,
                  durationSec: Math.min(30, pack.duration || 22),
                });
                setSynthAudioUrl(url);
              } finally {
                setSynthLoading(false);
              }
            }}
          >
            {synthLoading ? "⏳ Rendering Beat..." : "🎹 Play Beat Synth"}
          </button>
        </div>
      ) : null}

      <div className="suno-action-row">
        {!audio && (
          <button
            type="button"
            className="suno-make-btn"
            disabled={disabled}
            onClick={() => onMakeSong(pack)}
          >
            🎵 Make This Song · 50 🪙
          </button>
        )}
        {safeAudioHref && safeAudioHref !== "#" && (
          <a
            href={safeAudioHref}
            download={`${pack.title.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase() || `astrion-song-${index + 1}`}.${safeAudioHref.startsWith("blob:") || safeAudioHref.includes("wav") ? "wav" : "mp3"}`}
            target="_blank"
            rel="noopener noreferrer"
            className="download-image-btn"
          >
            ↓ Download Song
          </a>
        )}
        <button
          type="button"
          className="download-image-btn"
          onClick={() => setShowLyrics((v) => !v)}
        >
          {showLyrics ? "Hide Lyrics" : "📜 View Lyrics"}
        </button>
        <button
          type="button"
          className="download-image-btn"
          disabled={disabled}
          onClick={() => onRemix(pack)}
        >
          🎛 Remix Style
        </button>
        <button
          type="button"
          className="download-image-btn"
          disabled={disabled}
          onClick={onRegenerate}
        >
          ↻ Regenerate
        </button>
      </div>

      {showLyrics && (
        <div className="suno-lyrics-box">
          <div className="suno-lyrics-head">
            <span>
              <strong>Lyrics &amp; Structure</strong> · {pack.mood}
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="admin-mini-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(pack.styleTags);
                  setCopiedTags(true);
                  setTimeout(() => setCopiedTags(false), 1500);
                }}
              >
                {copiedTags ? "Tags Copied ✓" : "Copy Style"}
              </button>
              <button
                type="button"
                className="admin-mini-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(pack.lyrics);
                  setCopiedLyrics(true);
                  setTimeout(() => setCopiedLyrics(false), 1500);
                }}
              >
                {copiedLyrics ? "Lyrics Copied ✓" : "Copy Lyrics"}
              </button>
            </div>
          </div>
          <pre className="suno-lyrics-text">{pack.lyrics}</pre>
        </div>
      )}
    </div>
  );
}

async function getFreshAccessToken(
  supabaseClient: ReturnType<typeof createClient>,
  forceRefresh = false
): Promise<string> {
  if (!forceRefresh) {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    const session = sessionData.session;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      session?.access_token &&
      (!session.expires_at || session.expires_at - 90 > nowSec)
    ) {
      return session.access_token;
    }
  }

  const { data: refreshed, error } = await supabaseClient.auth.refreshSession();
  if (!error && refreshed.session?.access_token) {
    return refreshed.session.access_token;
  }

  const { data: fallbackSession } = await supabaseClient.auth.getSession();
  if (!forceRefresh && fallbackSession.session?.access_token) {
    return fallbackSession.session.access_token;
  }

  throw new Error("Session expired — please log out and sign in again.");
}

async function fetchWithFreshAuthFromClient(
  supabaseClient: ReturnType<typeof createClient>,
  url: string,
  init: RequestInit
): Promise<Response> {
  const sendOnce = async (forceRefresh: boolean) => {
    const token = await getFreshAccessToken(supabaseClient, forceRefresh);
    return fetch(url, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        Authorization: `Bearer ${token}`,
      },
    });
  };

  let res: Response;
  try {
    res = await sendOnce(false);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    await new Promise((r) => setTimeout(r, 900));
    res = await sendOnce(false);
  }

  if (res.status === 401) {
    res = await sendOnce(true);
  }
  return res;
}

async function shrinkDataUrlIfLarge(dataUrl: string | null): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith("data:image/") || dataUrl.length <= 900_000) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxSide = 1024;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.84));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export default function Home() {
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [register, setRegister] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authMessage, setAuthMessage] = useState("");

  const [chats, setChats] = useState<Chat[]>([]);
  const [currentChat, setCurrentChat] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [attachedDoc, setAttachedDoc] = useState<AttachedDoc | null>(null);
  const [activeView, setActiveView] = useState<"chat" | "music" | "website">("chat");
  const [studioWebsites, setStudioWebsites] = useState<SavedWebsiteItem[]>([]);
  const [activeWebsitePack, setActiveWebsitePack] = useState<WebsitePack | null>(
    null
  );
  const [activeWebsiteChatId, setActiveWebsiteChatId] = useState<string | null>(
    null
  );
  const [websiteLoading, setWebsiteLoading] = useState<boolean>(false);
  const [websiteError, setWebsiteError] = useState<string>("");
  const [musicTokens, setMusicTokens] = useState<number>(0);
  const [isInfiniteTokens, setIsInfiniteTokens] = useState<boolean>(false);
  const [canGiftTokens, setCanGiftTokens] = useState<boolean>(false);
  const [canClaimDaily, setCanClaimDaily] = useState<boolean>(false);
  const [claimingTokens, setClaimingTokens] = useState<boolean>(false);
  const [tokenNotice, setTokenNotice] = useState<string>("");
  const [giftModalOpen, setGiftModalOpen] = useState<boolean>(false);
  const [giftEmail, setGiftEmail] = useState<string>("");
  const [giftAmount, setGiftAmount] = useState<number>(150);
  const [giftGrantInfinite, setGiftGrantInfinite] = useState<boolean>(false);
  const [giftLoading, setGiftLoading] = useState<boolean>(false);
  const [giftFeedback, setGiftFeedback] = useState<string>("");
  const [giftError, setGiftError] = useState<string>("");
  const [studioCustomMode, setStudioCustomMode] = useState<boolean>(false);
  const [studioPrompt, setStudioPrompt] = useState<string>("");
  const [studioError, setStudioError] = useState<string>("");
  const [studioLoadingMode, setStudioLoadingMode] = useState<
    "song" | "lyrics" | null
  >(null);
  const [studioTracks, setStudioTracks] = useState<
    Array<{
      id: string;
      chatId: string;
      audio?: string;
      musicPack: MusicPack;
      summary: string;
    }>
  >([]);
  const [composerMode, setComposerMode] = useState<
    "auto" | "video" | "image" | "edit" | "mcqs" | "website"
  >("auto");
  const [musicStyle, setMusicStyle] = useState("");
  const [musicDuration, setMusicDuration] = useState<number>(35);
  const [musicInstrumental, setMusicInstrumental] = useState(false);
  const [musicCustomLyrics, setMusicCustomLyrics] = useState("");
  const [editorImageUrl, setEditorImageUrl] = useState<string | null>(null);
  const [videoRatio, setVideoRatio] = useState<"16:9" | "9:16" | "1:1">("9:16");
  const [videoDuration, setVideoDuration] = useState<number>(5);
  const [videoVoice, setVideoVoice] = useState<"auto" | "hindi" | "english" | "mute">("auto");
  const [videoProgressText, setVideoProgressText] = useState("");
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [astrionPlan, setAstrionPlan] = useState<"free" | "plus" | "pro">("free");
  const [videoPro, setVideoPro] = useState(false);
  const [canWebsitePlan, setCanWebsitePlan] = useState(false);
  const [trialActiveState, setTrialActiveState] = useState(false);
  const [trialUsedState, setTrialUsedState] = useState(false);
  const [trialExpiresAtState, setTrialExpiresAtState] = useState<string | null>(null);
  const [trialLoading, setTrialLoading] = useState(false);
  const directPlan = getDirectAstrionPlan(user);
  const directTrial = getDirectTrialState(user);
  const effectivePlan: "free" | "plus" | "pro" =
    astrionPlan === "pro" || directPlan === "pro"
      ? "pro"
      : astrionPlan === "plus" || directPlan === "plus"
        ? "plus"
        : "free";
  const effectiveTrialUsed = trialUsedState || directTrial.used;
  const effectiveTrialExpiresAt = trialExpiresAtState || directTrial.expiresAt;
  const effectiveTrialActive =
    effectivePlan === "free" && (trialActiveState || directTrial.isActive);
  const effectiveCanStartTrial =
    effectivePlan === "free" && !effectiveTrialUsed && !effectiveTrialActive;
  const effectiveVideoPro =
    videoPro ||
    effectiveTrialActive ||
    effectivePlan === "plus" ||
    effectivePlan === "pro";
  const effectiveCanWebsite =
    canWebsitePlan || effectiveTrialActive || effectivePlan === "pro";
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [paymentUrl, setPaymentUrl] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [checkoutPlanLoading, setCheckoutPlanLoading] = useState<"plus" | "pro" | null>(null);
  const [checkoutError, setCheckoutError] = useState("");
  const [emailCopied, setEmailCopied] = useState(false);
  const [chatSearch, setChatSearch] = useState("");
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [copiedMsgIndex, setCopiedMsgIndex] = useState<number | null>(null);
  const [speakingMsgIndex, setSpeakingMsgIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingKind, setLoadingKind] = useState<
    "chat" | "mcqs" | "image" | "edit" | "video" | "website"
  >("chat");
  const [streaming, setStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [openingChatId, setOpeningChatId] = useState<string | null>(null);
  const [chatLoadError, setChatLoadError] = useState("");

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const openChatSeqRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const submitFnRef = useRef<(overrideText?: string) => void>(() => { });
  const trackSeqRef = useRef(0);

  useEffect(() => {
    if (!plusMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (
        plusMenuRef.current &&
        !plusMenuRef.current.contains(e.target as Node)
      ) {
        setPlusMenuOpen(false);
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") setPlusMenuOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [plusMenuOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
  }, [input]);

  // Load the current authentication session.
  useEffect(() => {
    let mounted = true;

    supabase.auth.getUser().then(({ data }) => {
      if (mounted) setUser(data.user);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (!nextUser) {
        setChats([]);
        setMessages([]);
        setCurrentChat(null);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  // Load the user's cloud conversations.
  const loadChats = useCallback(async () => {
    const { data, error } = await supabase
      .from("conversations")
      .select("id,title,updated_at")
      .order("updated_at", { ascending: false });

    if (error) {
      console.error(error);
      return;
    }

    setChats(data || []);
  }, [supabase]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    supabase
      .from("conversations")
      .select("id,title,updated_at")
      .order("updated_at", { ascending: false })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.error(error);
          return;
        }
        setChats(data || []);
      });

    return () => {
      active = false;
    };
  }, [user, supabase]);

  // Load subscription status (Plus $5 / Pro $10 / 3-Day Trial) and verify Stripe redirect if present.
  useEffect(() => {
    if (!user) return;
    let active = true;

    async function syncBilling() {
      const { data: sessionData } = await supabase.auth.getSession();
      let accessToken = sessionData.session?.access_token;
      if (!accessToken || !active) return;

      const params = new URLSearchParams(window.location.search);
      const checkoutSession = params.get("checkout_session");
      if (checkoutSession) {
        await fetch("/api/billing", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            action: "verify",
            sessionId: checkoutSession,
          }),
        }).catch(() => null);
        window.history.replaceState({}, "", window.location.pathname);
      }

      let res = await fetch("/api/billing", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 401 && active) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        accessToken = refreshed?.data?.session?.access_token;
        if (accessToken) {
          res = await fetch("/api/billing", {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
        }
      }
      if (!res.ok || !active) return;
      const info = (await res.json()) as {
        plan?: "free" | "plus" | "pro";
        canVideo?: boolean;
        canWebsite?: boolean;
        isVideoPro?: boolean;
        isTrialActive?: boolean;
        trialUsed?: boolean;
        trialExpiresAt?: string | null;
        stripeConfigured?: boolean;
        paymentUrl?: string;
        supportEmail?: string;
      };
      if (!active) return;
      if (info.plan === "pro" || info.plan === "plus" || info.plan === "free") {
        setAstrionPlan(info.plan);
      }
      setVideoPro(Boolean(info.canVideo ?? info.isVideoPro));
      setCanWebsitePlan(Boolean(info.canWebsite ?? (info.plan === "pro" || info.isTrialActive)));
      setTrialActiveState(Boolean(info.isTrialActive));
      setTrialUsedState(Boolean(info.trialUsed));
      setTrialExpiresAtState(info.trialExpiresAt ?? null);
      setStripeConfigured(Boolean(info.stripeConfigured));
      setPaymentUrl(info.paymentUrl || "");
      setSupportEmail(info.supportEmail || "");

      const tokRes = await fetch("/api/music/tokens", {
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => null);
      if (tokRes?.ok && active) {
        const tokInfo = (await tokRes.json()) as {
          tokens?: number;
          isInfinite?: boolean;
          canGift?: boolean;
          canClaim?: boolean;
        };
        setMusicTokens(Number(tokInfo.tokens ?? 0));
        setIsInfiniteTokens(Boolean(tokInfo.isInfinite));
        setCanGiftTokens(Boolean(tokInfo.canGift));
        setCanClaimDaily(Boolean(tokInfo.canClaim));
      }

      const libRes = await fetch("/api/music", {
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => null);
      if (libRes?.ok && active) {
        const libData = (await libRes.json()) as {
          tracks?: Array<{
            id: string;
            chatId: string;
            audio?: string;
            musicPack: MusicPack;
            summary: string;
          }>;
        };
        if (Array.isArray(libData.tracks)) {
          setStudioTracks(libData.tracks);
        }
      }

      const webRes = await fetch("/api/website", {
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => null);
      if (webRes?.ok && active) {
        const webData = (await webRes.json()) as {
          websites?: SavedWebsiteItem[];
        };
        if (Array.isArray(webData.websites)) {
          setStudioWebsites(webData.websites);
        }
      }
    }

    void syncBilling();
    return () => {
      active = false;
    };
  }, [user, supabase]);

  // Scroll to latest message.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // Register or login.
  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthMessage("");

    try {
      if (register) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;

        if (data.session) {
          setAuthMessage("Account created successfully!");
        } else {
          setAuthMessage(
            "Account created. Check your email to confirm your account, then sign in."
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
      }

      setPassword("");
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "Authentication failed.";
      setAuthMessage(msg);
    } finally {
      setAuthLoading(false);
    }
  }

  // Logout.
  async function logout() {
    abortRef.current?.abort();
    await supabase.auth.signOut();
    setChats([]);
    setMessages([]);
    setCurrentChat(null);
    setAttachedImage(null);
    setAttachedDoc(null);
    setStudioWebsites([]);
    setActiveWebsitePack(null);
    setActiveWebsiteChatId(null);
  }

  // Start new conversation.
  function newChat() {
    abortRef.current?.abort();
    openChatSeqRef.current += 1;
    setOpeningChatId(null);
    setChatLoadError("");
    setLoading(false);
    setStreaming(false);
    setCurrentChat(null);
    setMessages([]);
    setInput("");
    setAttachedImage(null);
    setAttachedDoc(null);
    setComposerMode("auto");
    setActiveView("chat");
    setPlusMenuOpen(false);
    setSidebarOpen(false);
  }

  // Open saved conversation reliably via Vercel /api/chats with direct Supabase fallback & retry.
  async function openChat(id: string) {
    const seq = ++openChatSeqRef.current;
    abortRef.current?.abort();
    setLoading(false);
    setStreaming(false);
    setChatLoadError("");
    setOpeningChatId(id);
    setSidebarOpen(false);

    try {
      let { data: sessionData } = await supabase.auth.getSession();
      let accessToken = sessionData.session?.access_token;
      if (!accessToken) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        accessToken = refreshed?.data?.session?.access_token;
        sessionData = refreshed?.data ?? sessionData;
      }

      let loadedMessages: Message[] | null = null;
      let loadedId = id;

      if (accessToken) {
        let res = await fetch(`/api/chats?id=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }).catch(() => null);

        if (res && res.status === 401) {
          const refreshed = await supabase.auth.refreshSession().catch(() => null);
          const freshTok = refreshed?.data?.session?.access_token;
          if (freshTok) {
            res = await fetch(`/api/chats?id=${encodeURIComponent(id)}`, {
              headers: { Authorization: `Bearer ${freshTok}` },
            }).catch(() => null);
          }
        }

        if (res && res.ok) {
          const json = (await res.json()) as { id?: string; messages?: Message[] };
          loadedId = json.id || id;
          loadedMessages = Array.isArray(json.messages) ? json.messages : [];
        } else if (res && res.status === 404) {
          await loadChats();
          throw new Error("This conversation was already deleted.");
        }
      }

      if (loadedMessages === null) {
        const { data, error } = await supabase
          .from("conversations")
          .select("id,messages")
          .eq("id", id)
          .single();

        if (error) {
          throw new Error(error.message || "Could not load conversation.");
        }
        loadedId = data.id;
        loadedMessages = Array.isArray(data.messages) ? data.messages : [];
      }

      if (openChatSeqRef.current !== seq) return;
      setCurrentChat(loadedId);
      setMessages(loadedMessages);
      setAttachedImage(null);
      setAttachedDoc(null);
      setComposerMode("auto");
      setActiveView("chat");
      setPlusMenuOpen(false);
    } catch (err: unknown) {
      if (openChatSeqRef.current !== seq) return;
      const msg =
        err instanceof Error ? err.message : "Could not load conversation.";
      setChatLoadError(msg);
    } finally {
      if (openChatSeqRef.current === seq) {
        setOpeningChatId(null);
      }
    }
  }

  // Delete conversation.
  async function deleteChat(id: string) {
    if (!confirm("Delete this conversation permanently?")) {
      return;
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    let deleted = false;
    if (accessToken) {
      const res = await fetch(`/api/chats?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => null);
      if (res?.ok) deleted = true;
    }

    if (!deleted) {
      const { error } = await supabase
        .from("conversations")
        .delete()
        .eq("id", id);

      if (error) {
        alert(error.message);
        return;
      }
    }

    if (currentChat === id) {
      newChat();
    }

    await loadChats();
  }

  async function handleFilePicked(file?: File | null) {
    if (!file) return;
    if (file.type.startsWith("image/")) {
      try {
        const compressed = await compressImageFile(file);
        setAttachedImage(compressed);
      } catch (err) {
        alert(err instanceof Error ? err.message : "Could not attach image.");
      }
      return;
    }

    const isTextLike =
      file.type.startsWith("text/") ||
      /\.(txt|md|csv|json|js|ts|tsx|jsx|py|html|css|sql|xml|yaml|yml)$/i.test(
        file.name
      );
    if (!isTextLike) {
      alert(
        "Please attach an image or a text/notes/code file (.txt, .md, .csv, .json, .py, .js, etc.)."
      );
      return;
    }

    try {
      const content = (await file.text()).slice(0, 20000);
      setAttachedDoc({ name: file.name, content });
    } catch {
      alert("Could not read document file.");
    }
  }

  function updateSidebarOptimistic(savedId: string, title: string) {
    setChats((previous) => {
      const existing = previous.find((c) => c.id === savedId);
      const now = new Date().toISOString();
      if (existing) {
        return [
          { ...existing, updated_at: now },
          ...previous.filter((c) => c.id !== savedId),
        ];
      }
      return [{ id: savedId, title, updated_at: now }, ...previous];
    });
  }

  function fetchWithFreshAuth(url: string, init: RequestInit): Promise<Response> {
    return fetchWithFreshAuthFromClient(supabase, url, init);
  }

  async function claimDailyTokens() {
    if (!user || claimingTokens || !canClaimDaily) return;
    setClaimingTokens(true);
    setTokenNotice("");
    try {
      const res = await fetchWithFreshAuth("/api/music/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim" }),
      });
      const data = (await res.json()) as {
        tokens?: number;
        canClaim?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Could not claim daily tokens.");
      }
      setMusicTokens(Number(data.tokens ?? 150));
      setCanClaimDaily(false);
      setStudioError("");
      setTokenNotice("+150 tokens claimed!");
      setTimeout(() => setTokenNotice(""), 2500);
    } catch (err: unknown) {
      setTokenNotice(
        err instanceof Error ? err.message : "Could not claim tokens."
      );
      setTimeout(() => setTokenNotice(""), 3000);
    } finally {
      setClaimingTokens(false);
    }
  }

  async function sendTokenGift(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !canGiftTokens || giftLoading) return;
    const recipient = giftEmail.trim();
    if (!recipient) {
      setGiftError("Please enter the recipient's email address.");
      return;
    }

    setGiftLoading(true);
    setGiftError("");
    setGiftFeedback("");
    try {
      const res = await fetchWithFreshAuth("/api/music/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "gift",
          targetEmail: recipient,
          amount: giftGrantInfinite ? 0 : Math.max(1, Math.round(giftAmount || 150)),
          ...(giftGrantInfinite ? { infinite: true } : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        targetEmail?: string;
        tokens?: number;
        isInfinite?: boolean;
        giftedAmount?: number;
      };
      if (!res.ok) {
        throw new Error(data.error || "Could not send gift.");
      }
      setGiftFeedback(
        data.isInfinite
          ? `Granted ∞ Infinite tokens to ${data.targetEmail}!`
          : `Gifted +${data.giftedAmount} tokens to ${data.targetEmail} (Balance: ${data.tokens} 🪙)`
      );
      setGiftEmail("");
    } catch (err: unknown) {
      setGiftError(err instanceof Error ? err.message : "Could not send gift.");
    } finally {
      setGiftLoading(false);
    }
  }

  // Music Studio generator: Make Lyrics (free) or Make Song (50 tokens per song) via /api/music.
  async function generateMusic(
    text?: string,
    mode: "song" | "lyrics" = "song",
    overrides?: {
      lyrics?: string;
      style?: string;
      instrumental?: boolean;
      duration?: number;
      chatId?: string | null;
    }
  ) {
    const prompt = (text ?? studioPrompt).trim();
    const chosenLyrics = (overrides?.lyrics ?? musicCustomLyrics).trim();
    const chosenStyle = (overrides?.style ?? musicStyle).trim();
    const chosenInstrumental = overrides?.instrumental ?? musicInstrumental;
    const chosenDur = overrides?.duration ?? musicDuration;

    if ((!prompt && !chosenLyrics && !chosenStyle) || studioLoadingMode || !user) {
      return;
    }

    if (mode === "song" && !isInfiniteTokens && musicTokens < 50) {
      setStudioError(
        canClaimDaily
          ? "You need 50 tokens per song — click '🎁 Claim 150 Daily' at the top first!"
          : `You need 50 tokens per song (current balance: ${musicTokens}). Come back tomorrow to claim 150 more daily tokens.`
      );
      return;
    }

    setStudioError("");
    setStudioLoadingMode(mode);

    try {
      const response = await fetchWithFreshAuth("/api/music", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          prompt:
            prompt ||
            (chosenLyrics
              ? "Turn these custom lyrics into a full song"
              : chosenStyle),
          style: chosenStyle,
          lyrics: chosenLyrics,
          instrumental: chosenInstrumental,
          duration: chosenDur,
          chatId: overrides?.chatId ?? null,
        }),
      });

      const result = (await response.json()) as {
        error?: string;
        chatId?: string;
        audio?: string | null;
        musicPack?: MusicPack;
        summary?: string;
        tokensRemaining?: number;
        tokens?: number;
      };

      if (typeof result.tokensRemaining === "number") {
        setMusicTokens(result.tokensRemaining);
      } else if (typeof result.tokens === "number") {
        setMusicTokens(result.tokens);
      }

      if (!response.ok || !result.musicPack) {
        throw new Error(result.error || "Music generation failed.");
      }

      trackSeqRef.current += 1;
      const trackLocalId = trackSeqRef.current;
      const savedId = result.chatId || `studio-${trackLocalId}`;
      const pack = result.musicPack;

      if (mode === "lyrics") {
        setMusicCustomLyrics(pack.lyrics);
        if (!musicStyle && pack.genre) setMusicStyle(pack.genre);
        setStudioCustomMode(true);
      }

      setStudioTracks((prev) => [
        {
          id: `${savedId}-${trackLocalId}`,
          chatId: savedId,
          ...(result.audio ? { audio: result.audio } : {}),
          musicPack: pack,
          summary:
            result.summary ||
            (mode === "lyrics"
              ? `✍ Lyrics ready for "${pack.title}"`
              : `🎵 "${pack.title}" ready!`),
        },
        ...prev,
      ]);

      updateSidebarOptimistic(
        savedId,
        `${mode === "lyrics" ? "✍" : "🎵"} ${pack.title.slice(0, 62)}`
      );
    } catch (error: unknown) {
      setStudioError(
        error instanceof Error ? error.message : "Music Studio failed."
      );
    } finally {
      setStudioLoadingMode(null);
    }
  }

  // Generate an interactive Live MCQs Quiz via /api/mcqs.
  async function generateMcqs(
    text?: string,
    imageOverride?: string | null,
    docOverride?: AttachedDoc | null
  ) {
    const topic = (text ?? input).trim();
    const imgToSend = imageOverride !== undefined ? imageOverride : attachedImage;
    const docToSend = docOverride !== undefined ? docOverride : attachedDoc;
    if ((!topic && !imgToSend && !docToSend) || loading || !user) return;

    setInput("");
    setAttachedImage(null);
    setAttachedDoc(null);
    setMessages((previous) => [
      ...previous,
      {
        role: "user",
        content: docToSend
          ? `[MCQs] 📄 ${docToSend.name}${topic ? ` — ${topic}` : ""}`
          : topic
            ? `[MCQs] ${topic}`
            : "[MCQs] From uploaded image",
        ...(imgToSend ? { image: imgToSend } : {}),
      },
    ]);
    setLoadingKind("mcqs");
    setLoading(true);
    setStreaming(false);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetchWithFreshAuth("/api/mcqs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          topic,
          chatId: currentChat,
          imageData: imgToSend,
          fileText: docToSend?.content || "",
          fileName: docToSend?.name || "",
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not create MCQs test.");
      }

      const savedId = result.chatId as string;
      setCurrentChat(savedId);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: result.summary,
          mcqs: result.mcqs,
        },
      ]);
      updateSidebarOptimistic(
        savedId,
        `☑ ${(result.mcqs?.title || topic || "Live MCQs").slice(0, 65)}`
      );
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const msg =
        error instanceof Error ? error.message : "MCQs generation failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not create MCQs test: " + msg,
        },
      ]);
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  async function buildWebsiteInStudio(params: {
    prompt: string;
    stack: WebsiteLanguage;
    template: WebsiteTemplate;
    theme: WebsiteTheme;
    currentHtml?: string;
    currentFiles?: WebsiteFile[];
    chatId?: string | null;
  }): Promise<boolean> {
    if (!user || websiteLoading) return false;
    if (!effectiveCanWebsite) {
      setCheckoutError("");
      setUpgradeModalOpen(true);
      return false;
    }
    setWebsiteLoading(true);
    setWebsiteError("");

    try {
      const response = await fetchWithFreshAuth("/api/website", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: params.prompt,
          stack: params.stack,
          template: params.template,
          theme: params.theme,
          currentHtml: params.currentHtml || "",
          currentFiles: params.currentFiles || [],
          chatId: params.chatId || null,
        }),
      });

      const result = (await response.json()) as {
        error?: string;
        chatId?: string;
        websitePack?: WebsitePack;
      };
      if (!response.ok || !result.websitePack) {
        throw new Error(result.error || "Could not build website.");
      }

      const savedId = String(result.chatId || "");
      const pack = result.websitePack;
      setActiveWebsitePack(pack);
      setActiveWebsiteChatId(savedId || null);
      if (savedId) {
        setStudioWebsites((prev) => [
          {
            id: `${savedId}-${Date.now()}`,
            chatId: savedId,
            websitePack: pack,
            updatedAt: new Date().toISOString(),
          },
          ...prev.filter((item) => item.chatId !== savedId),
        ]);
        updateSidebarOptimistic(savedId, `🌐 ${pack.title.slice(0, 65)}`);
      }
      return true;
    } catch (error: unknown) {
      setWebsiteError(
        error instanceof Error ? error.message : "Could not build website."
      );
      return false;
    } finally {
      setWebsiteLoading(false);
    }
  }

  async function generateWebsiteFromChat(
    text?: string,
    imageOverride?: string | null
  ) {
    const prompt = (text ?? input).trim();
    const imgToSend = imageOverride !== undefined ? imageOverride : attachedImage;
    if ((!prompt && !imgToSend) || loading || !user) return;

    if (!effectiveCanWebsite) {
      setPlusMenuOpen(false);
      setCheckoutError("");
      setUpgradeModalOpen(true);
      return;
    }

    setInput("");
    setAttachedImage(null);
    setAttachedDoc(null);
    setMessages((previous) => [
      ...previous,
      {
        role: "user",
        content: prompt ? `[Website] ${prompt}` : "[Website] From uploaded image",
        ...(imgToSend ? { image: imgToSend } : {}),
      },
    ]);
    setLoadingKind("website");
    setLoading(true);
    setStreaming(false);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetchWithFreshAuth("/api/website", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          template: "auto",
          theme: "auto",
          chatId: currentChat,
          imageData: imgToSend || "",
        }),
      });

      const result = (await response.json()) as {
        error?: string;
        chatId?: string;
        websitePack?: WebsitePack;
        summary?: string;
      };
      if (!response.ok || !result.websitePack) {
        throw new Error(result.error || "Could not build website.");
      }

      const savedId = String(result.chatId || "");
      const pack = result.websitePack;
      setCurrentChat(savedId);
      setActiveWebsitePack(pack);
      setActiveWebsiteChatId(savedId);
      setStudioWebsites((prev) => [
        {
          id: `${savedId}-${Date.now()}`,
          chatId: savedId,
          websitePack: pack,
          updatedAt: new Date().toISOString(),
        },
        ...prev.filter((item) => item.chatId !== savedId),
      ]);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: result.summary || `Built ${pack.title}`,
          websitePack: pack,
        },
      ]);
      updateSidebarOptimistic(savedId, `🌐 ${pack.title.slice(0, 65)}`);
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const msg =
        error instanceof Error ? error.message : "Website generation failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not build website: " + msg,
        },
      ]);
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  // Start 3-day free trial for free users.
  async function startFreeTrial() {
    if (trialLoading || !user) return;
    setTrialLoading(true);
    setCheckoutError("");
    try {
      const res = await fetchWithFreshAuth("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start_trial" }),
      });
      const data = (await res.json()) as {
        error?: string;
        trialExpiresAt?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Could not activate 3-day free trial.");
      }
      setTrialActiveState(true);
      setTrialUsedState(true);
      setTrialExpiresAtState(data.trialExpiresAt || null);
      setVideoPro(true);
      setCanWebsitePlan(true);
      setUpgradeModalOpen(false);
    } catch (err: unknown) {
      setCheckoutError(
        err instanceof Error ? err.message : "Could not activate 3-day free trial."
      );
    } finally {
      setTrialLoading(false);
    }
  }

  // Start Stripe checkout for ASTRION Plus ($5/mo) or ASTRION Pro ($10/mo).
  async function startPlanCheckout(plan: "plus" | "pro") {
    setCheckoutPlanLoading(plan);
    setCheckoutError("");
    try {
      const res = await fetchWithFreshAuth("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "checkout", plan }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || "Could not start checkout.");
      }
      if (!isSafeCheckoutUrl(data.url)) {
        throw new Error("Blocked untrusted checkout redirect URL.");
      }
      window.location.assign(data.url);
    } catch (err: unknown) {
      setCheckoutError(
        err instanceof Error ? err.message : "Could not start checkout."
      );
    } finally {
      setCheckoutPlanLoading(null);
    }
  }

  // Generate an AI video (1s-20s) via 2-stage Google Flow pipeline: Prepare (Keyframe + Voiceover) -> Render Scene 1..N (Wan 2.2 I2V).
  async function generateVideo(
    text?: string,
    imageOverride?: string | null,
    ratioOverride?: "16:9" | "9:16" | "1:1",
    durationOverride?: number
  ) {
    const prompt = (text ?? input).trim();
    const imgToSend = imageOverride !== undefined ? imageOverride : attachedImage;
    const ratio = ratioOverride ?? videoRatio;
    const promptDurMatch = prompt.match(
      /\b(\d{1,2})[\s-]*(?:s|sec|secs|second|seconds)\b/i
    );
    const chosenDur = Math.min(
      20,
      Math.max(
        1,
        durationOverride ??
        (promptDurMatch ? Number(promptDurMatch[1]) : videoDuration)
      )
    );
    if ((!prompt && !imgToSend) || loading || !user) return;

    if (!effectiveVideoPro) {
      setPlusMenuOpen(false);
      setCheckoutError("");
      setUpgradeModalOpen(true);
      return;
    }

    setInput("");
    setAttachedImage(null);
    setAttachedDoc(null);
    setComposerMode("auto");
    setPlusMenuOpen(false);
    setMessages((previous) => [
      ...previous,
      {
        role: "user",
        content: `[Video · ${chosenDur}s] ${prompt || "Animate attached image"}`,
        ...(imgToSend ? { image: imgToSend } : {}),
      },
    ]);
    setLoadingKind("video");
    setVideoProgressText("Creating Google Flow keyframe & AI voiceover...");
    setLoading(true);
    setStreaming(false);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const compactImgToSend = await shrinkDataUrlIfLarge(imgToSend);

      // Stage 1: Prepare Director Pack + Crisp Keyframe + Gemini TTS Voiceover.
      const prepRes = await fetchWithFreshAuth("/api/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          stage: "prepare",
          prompt,
          chatId: currentChat,
          aspectRatio: ratio,
          duration: chosenDur,
          voiceLang: videoVoice,
          imageData: compactImgToSend,
        }),
      });

      const prepData = await prepRes.json();
      if (prepRes.status === 402 || prepData.code === "VIDEO_PRO_REQUIRED") {
        setVideoPro(false);
        setUpgradeModalOpen(true);
        setMessages((previous) => previous.slice(0, -1));
        return;
      }
      if (!prepRes.ok) {
        throw new Error(prepData.error || "Video preparation failed.");
      }

      const savedId = prepData.chatId as string;
      const totalDur = Number(prepData.totalDuration) || chosenDur;
      const sceneCount = Number(prepData.sceneCount) || 1;
      const pack = prepData.videoPack as VideoDirectorPack | undefined;
      const keyframeUrl = (prepData.keyframeUrl as string | null) || "";
      const prepKeyframes = Array.isArray(prepData.keyframes)
        ? (prepData.keyframes as string[])
        : [];
      const allKeyframes =
        prepKeyframes.length > 0
          ? prepKeyframes
          : imgToSend || keyframeUrl
            ? [imgToSend || keyframeUrl]
            : [];
      const audioUrl = (prepData.audioUrl as string | null) || undefined;

      setCurrentChat(savedId);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: `Creating ${totalDur}s AI Video (${ratio}): ${pack?.title || prompt}...`,
          keyframe: imgToSend || keyframeUrl || undefined,
          keyframes: allKeyframes,
          audio: audioUrl,
          clips: [],
          videoPack: pack,
        },
      ]);
      updateSidebarOptimistic(
        savedId,
        `🎬 ${(pack?.title || prompt || "AI Video").slice(0, 65)}`
      );

      // Stage 2: Animate each scene (Scene 1..N) cleanly via Cloud AI Video -> Full 1-20s Multi-Scene Motion fallback.
      let renderedSec = 0;
      let cloudClips: VideoClip[] = [];
      let lastRenderErr = "";

      for (let sIdx = 0; sIdx < sceneCount; sIdx++) {
        if (controller.signal.aborted) break;
        const remaining = Math.max(1, totalDur - renderedSec);
        const nextClipDur = Math.min(5, remaining);
        setVideoProgressText(
          sceneCount > 1
            ? `Animating Scene ${sIdx + 1}/${sceneCount} (${renderedSec + nextClipDur}s / ${totalDur}s)...`
            : `Animating ${totalDur}s AI video via Google Flow engine...`
        );

        const sceneDef = pack?.scenes?.[sIdx];
        const sceneKfUrl = allKeyframes[sIdx] || allKeyframes[0] || "";
        let renderRes: Response | null = null;
        let renderData: {
          video?: string;
          clips?: VideoClip[];
          error?: string;
          code?: string;
        } = {};

        for (let attempt = 0; attempt < 2; attempt++) {
          if (controller.signal.aborted) break;
          if (attempt > 0) {
            setVideoProgressText(
              `Retrying Scene ${sIdx + 1}/${sceneCount}...`
            );
            await new Promise((r) => setTimeout(r, 1500));
          }
          renderRes = await fetchWithFreshAuth("/api/video", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              stage: "render",
              chatId: savedId,
              prompt,
              sceneIndex: sIdx,
              clipDuration: nextClipDur,
              aspectRatio: ratio,
              duration: totalDur,
              clipPrompt: sceneDef?.prompt || pack?.motionPrompt || prompt,
              keyframePrompt:
                sceneDef?.keyframePrompt || pack?.keyframePrompt || prompt,
              sceneLabel: sceneDef?.label || `Scene ${sIdx + 1}`,
              keyframeUrl: sceneKfUrl.startsWith("https://") ? sceneKfUrl : "",
              imageData: sIdx === 0 ? compactImgToSend : "",
            }),
          }).catch(() => null);

          renderData = renderRes
            ? ((await renderRes.json().catch(() => ({}))) as {
              video?: string;
              clips?: VideoClip[];
              error?: string;
              code?: string;
            })
            : {};

          if ((renderRes && renderRes.ok) || renderData.code === "GPU_BUSY") {
            break;
          }
        }

        if (!renderRes || !renderRes.ok) {
          lastRenderErr =
            renderData.error ||
            "Video GPU is busy right now. Tap Regenerate Video to retry.";
          break;
        }

        if (Array.isArray(renderData.clips) && renderData.clips.length > 0) {
          const nextClips = renderData.clips;
          const nextRenderedSec = nextClips.reduce((acc, c) => acc + c.duration, 0);
          cloudClips = nextClips;
          renderedSec = nextRenderedSec;
          setMessages((previous) => {
            const updated = [...previous];
            const last = updated[updated.length - 1];
            if (last && last.role === "assistant") {
              updated[updated.length - 1] = {
                ...last,
                content:
                  nextRenderedSec >= totalDur
                    ? `AI Video (${totalDur}s · ${ratio}) ready: ${pack?.title || prompt}`
                    : `Rendered ${nextRenderedSec}s / ${totalDur}s: ${pack?.title || prompt}...`,
                video: renderData.video || nextClips[0]?.url,
                clips: nextClips,
              };
            }
            return updated;
          });
        }
      }

      if (!controller.signal.aborted) {
        if (cloudClips.length === 0 && allKeyframes.length > 0) {
          // Render the FULL requested duration (5s, 10s, 15s, or 20s) across all multi-scene AI keyframes + audio.
          const motionFull = await renderMotionVideoFromKeyframes({
            keyframes: allKeyframes,
            aspectRatio: ratio,
            durationSec: totalDur,
            audioUrl,
            subtitleText: pack?.spokenDialogue || "",
            onProgress: (pct, sNum, sTot) =>
              setVideoProgressText(
                `Rendering ${totalDur}s AI multi-scene video · ${pct}% (Scene ${sNum}/${sTot})...`
              ),
          });

          setMessages((previous) => {
            const updated = [...previous];
            const last = updated[updated.length - 1];
            if (last && last.role === "assistant") {
              updated[updated.length - 1] = motionFull
                ? {
                  ...last,
                  content: `AI Video (${motionFull.duration}s · ${ratio}) ready: ${pack?.title || prompt}`,
                  video: motionFull.url,
                  clips: [
                    {
                      url: motionFull.url,
                      duration: motionFull.duration,
                      label: `${motionFull.duration}s Full Video`,
                      hasEmbeddedAudio: motionFull.hasAudio,
                    },
                  ],
                }
                : {
                  ...last,
                  content: lastRenderErr || "Video GPU is busy right now. Tap Regenerate Video to retry.",
                };
            }
            return updated;
          });
        } else if (cloudClips.length > 0 && renderedSec < totalDur && allKeyframes.length > 0) {
          // Cloud GPU completed partial scenes — fill remaining seconds and stitch into ONE full 10-20s video!
          const remainingDur = Math.max(1, totalDur - renderedSec);
          const remainingKfs = allKeyframes.slice(cloudClips.length);
          const extraMotion = await renderMotionVideoFromKeyframes({
            keyframes: remainingKfs.length > 0 ? remainingKfs : allKeyframes,
            aspectRatio: ratio,
            durationSec: remainingDur,
            subtitleText: pack?.spokenDialogue || "",
            onProgress: (pct) =>
              setVideoProgressText(
                `Completing full ${totalDur}s video · ${pct}%...`
              ),
          });
          const allUrls = extraMotion
            ? [...cloudClips.map((c) => c.url), extraMotion.url]
            : cloudClips.map((c) => c.url);
          setVideoProgressText(`Combining full ${totalDur}s video with AI voiceover...`);
          const stitched = await mergeVideoClipsWithAudio({
            clipUrls: allUrls,
            aspectRatio: ratio,
            audioUrl,
          });
          if (stitched) {
            setMessages((previous) => {
              const updated = [...previous];
              const last = updated[updated.length - 1];
              if (last && last.role === "assistant") {
                updated[updated.length - 1] = {
                  ...last,
                  content: `AI Video (${totalDur}s · ${ratio}) ready: ${pack?.title || prompt}`,
                  video: stitched.url,
                  clips: [
                    {
                      url: stitched.url,
                      duration: totalDur,
                      label: `${totalDur}s Full Video`,
                      hasEmbeddedAudio: stitched.hasAudio,
                    },
                  ],
                };
              }
              return updated;
            });
          }
        } else if (cloudClips.length > 1) {
          // Stitch all cloud-rendered 5s clips + audio into one continuous 10-20s video.
          setVideoProgressText(`Stitching ${totalDur}s full video with AI voiceover...`);
          const stitched = await mergeVideoClipsWithAudio({
            clipUrls: cloudClips.map((c) => c.url),
            aspectRatio: ratio,
            audioUrl,
            onProgress: (cNum, cTot) =>
              setVideoProgressText(`Stitching ${totalDur}s video (Part ${cNum}/${cTot})...`),
          });
          if (stitched) {
            setMessages((previous) => {
              const updated = [...previous];
              const last = updated[updated.length - 1];
              if (last && last.role === "assistant") {
                updated[updated.length - 1] = {
                  ...last,
                  content: `AI Video (${totalDur}s · ${ratio}) ready: ${pack?.title || prompt}`,
                  video: stitched.url,
                  clips: [
                    {
                      url: stitched.url,
                      duration: stitched.duration,
                      label: `${stitched.duration}s Full Video`,
                      hasEmbeddedAudio: stitched.hasAudio,
                    },
                  ],
                };
              }
              return updated;
            });
          }
        }
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const msg =
        error instanceof Error ? error.message : "AI video generation failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not generate AI video: " + msg,
        },
      ]);
    } finally {
      abortRef.current = null;
      setVideoProgressText("");
      setLoading(false);
    }
  }

  // Generate an image via /api/image.
  async function generateImage(text?: string) {
    const prompt = (text ?? input).trim();
    if (!prompt || loading || !user) return;

    setInput("");
    setMessages((previous) => [
      ...previous,
      { role: "user", content: `[Image] ${prompt}` },
    ]);
    setLoadingKind("image");
    setLoading(true);
    setStreaming(false);

    try {
      const response = await fetchWithFreshAuth("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          chatId: currentChat,
          aspectRatio: "1:1",
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Image generation failed.");
      }

      const savedId = result.chatId as string;
      setCurrentChat(savedId);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: result.caption || `Generated image for: ${prompt}`,
          image: result.image,
        },
      ]);
      updateSidebarOptimistic(savedId, `🎨 ${prompt.slice(0, 65)}`);
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "Image generation failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not generate image: " + msg,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  // Edit an attached or existing image via /api/image (AI edit mode).
  async function editImage(
    text?: string,
    sourceOverride?: string | null,
    aspectOverride?: "auto" | "1:1" | "16:9" | "9:16" | "4:3" | "3:4",
    maskImage?: string | null
  ) {
    const prompt = (text ?? input).trim();
    const sourceImg = sourceOverride !== undefined ? sourceOverride : attachedImage;
    if (!prompt || !sourceImg || loading || !user) return;

    setInput("");
    if (sourceOverride === undefined) {
      setAttachedImage(null);
    }
    setMessages((previous) => [
      ...previous,
      { role: "user", content: `[Edit Image] ${prompt}`, image: sourceImg },
    ]);
    setLoadingKind("edit");
    setLoading(true);
    setStreaming(false);

    try {
      const response = await fetchWithFreshAuth("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          sourceImage: sourceImg,
          maskImage: maskImage || undefined,
          chatId: currentChat,
          aspectRatio: aspectOverride || "auto",
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Image edit failed.");
      }

      const savedId = result.chatId as string;
      setCurrentChat(savedId);
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: result.caption || `Edited image for: ${prompt}`,
          image: result.image,
        },
      ]);
      updateSidebarOptimistic(savedId, `🪄 ${prompt.slice(0, 65)}`);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Image edit failed.";
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "Sorry, could not edit image: " + msg,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  // Send prompt (and optional uploaded image/doc) to /api/chat and stream response.
  async function sendMessage(
    text?: string,
    imageOverride?: string | null,
    docOverride?: AttachedDoc | null
  ) {
    const rawPrompt = (text ?? input).trim();
    const imgToSend = imageOverride !== undefined ? imageOverride : attachedImage;
    const docToSend = docOverride !== undefined ? docOverride : attachedDoc;
    if ((!rawPrompt && !imgToSend && !docToSend) || loading || !user) return;

    const displayPrompt = docToSend
      ? `📄 ${docToSend.name} — ${rawPrompt || "Analyze this file"}`
      : rawPrompt || "Analyze this image and explain what is shown clearly.";

    setInput("");
    setAttachedImage(null);
    setAttachedDoc(null);
    setMessages((previous) => [
      ...previous,
      {
        role: "user",
        content: displayPrompt,
        ...(imgToSend ? { image: imgToSend } : {}),
      },
    ]);
    setLoadingKind("chat");
    setLoading(true);
    setStreaming(false);

    let hasAssistantBubble = false;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetchWithFreshAuth("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          message: rawPrompt,
          imageData: imgToSend,
          fileText: docToSend?.content || "",
          fileName: docToSend?.name || "",
          chatId: currentChat,
        }),
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        throw new Error(errorBody?.error || "AI request failed.");
      }

      if (!response.body) {
        throw new Error("Empty response stream.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;

          const event = JSON.parse(line) as {
            delta?: string;
            done?: boolean;
            chatId?: string;
            error?: string;
          };

          if (event.error) {
            throw new Error(event.error);
          }

          if (event.delta) {
            const deltaText = event.delta;
            if (!hasAssistantBubble) {
              hasAssistantBubble = true;
              setStreaming(true);
              setMessages((previous) => [
                ...previous,
                { role: "assistant", content: deltaText },
              ]);
            } else {
              setMessages((previous) => {
                const updated = [...previous];
                const last = updated[updated.length - 1];
                if (last && last.role === "assistant") {
                  updated[updated.length - 1] = {
                    ...last,
                    content: last.content + deltaText,
                  };
                }
                return updated;
              });
            }
          }

          if (event.done && event.chatId) {
            const savedId = event.chatId;
            setCurrentChat(savedId);
            updateSidebarOptimistic(
              savedId,
              (imgToSend ? `🖼 ${displayPrompt}` : displayPrompt).slice(0, 70)
            );
          }
        }
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const msg =
        error instanceof Error ? error.message : "AI request failed.";
      setMessages((previous) => {
        if (hasAssistantBubble) {
          const updated = [...previous];
          const last = updated[updated.length - 1];
          if (last && last.role === "assistant") {
            updated[updated.length - 1] = {
              ...last,
              content:
                (last.content ? last.content + "\n\n" : "") +
                "Sorry, an error occurred: " +
                msg,
            };
          }
          return updated;
        }
        return [
          ...previous,
          {
            role: "assistant",
            content: "Sorry, an error occurred: " + msg,
          },
        ];
      });
    } finally {
      abortRef.current = null;
      setLoading(false);
      setStreaming(false);
    }
  }

  function stopGeneration() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setStreaming(false);
  }

  function toggleSpeak(index: number, text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      alert("Text-to-speech is not supported in this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    if (speakingMsgIndex === index) {
      setSpeakingMsgIndex(null);
      return;
    }
    const cleanText = text.replace(/```[\s\S]*?```/g, "Code block.").replace(/[*#`_>]/g, "");
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.onend = () => setSpeakingMsgIndex(null);
    utter.onerror = () => setSpeakingMsgIndex(null);
    setSpeakingMsgIndex(index);
    window.speechSynthesis.speak(utter);
  }

  function regenerateFromMessage(assistantIndex: number) {
    if (loading) return;
    for (let i = assistantIndex - 1; i >= 0; i--) {
      const prev = messages[i];
      if (prev.role === "user") {
        if (/^(?:\[Lyrics\]\s*)+/i.test(prev.content)) {
          void generateMusic(
            prev.content.replace(/^(?:\[Lyrics\]\s*)+/gi, "").trim(),
            "lyrics"
          );
        } else if (/^(?:\[(?:Music|Song)\]\s*)+/i.test(prev.content)) {
          const targetMsg = messages[assistantIndex];
          void generateMusic(
            prev.content.replace(/^(?:\[(?:Music|Song)\]\s*)+/gi, "").trim(),
            "song",
            targetMsg?.musicPack
              ? {
                lyrics: targetMsg.musicPack.lyrics,
                style: targetMsg.musicPack.styleTags,
                instrumental: targetMsg.musicPack.instrumental,
                duration: targetMsg.musicPack.duration,
              }
              : undefined
          );
        } else if (/^(?:\[MCQs\]\s*)+/i.test(prev.content)) {
          void generateMcqs(
            prev.content.replace(/^(?:\[MCQs\]\s*)+/gi, "").trim(),
            prev.image ?? null,
            null
          );
        } else if (/^\[Video(?:\s*·\s*(\d+)s)?\]\s*/i.test(prev.content)) {
          const durMatch = prev.content.match(/^\[Video(?:\s*·\s*(\d+)s)?\]\s*/i);
          const prevDur = durMatch?.[1] ? Number(durMatch[1]) : videoDuration;
          void generateVideo(
            prev.content.replace(/^(?:\[Video(?:\s*·\s*\d+s)?\]\s*)+/gi, "").trim(),
            prev.image ?? null,
            videoRatio,
            prevDur
          );
        } else if (/^(?:\[Edit\s*Image\]\s*)+/i.test(prev.content)) {
          void editImage(
            prev.content.replace(/^(?:\[Edit\s*Image\]\s*)+/gi, "").trim(),
            prev.image ?? null
          );
        } else if (/^(?:\[Image\]\s*)+/i.test(prev.content)) {
          void generateImage(
            prev.content.replace(/^(?:\[Image\]\s*)+/gi, "").trim()
          );
        } else {
          void sendMessage(prev.content, prev.image ?? null, null);
        }
        return;
      }
    }
  }

  function findLatestChatImage(): string | null {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].image) return messages[i].image || null;
    }
    return null;
  }

  function handleSubmit(overrideText?: string) {
    const prompt = (overrideText ?? input).trim();
    if ((!prompt && !attachedImage && !attachedDoc) || loading || !user) return;

    setPlusMenuOpen(false);

    if (composerMode === "website" || (!attachedDoc && isAiToolIntent(prompt))) {
      setComposerMode("auto");
      void generateWebsiteFromChat(prompt, attachedImage);
      return;
    }

    if (composerMode === "mcqs" || isMcqIntent(prompt)) {
      setComposerMode("auto");
      void generateMcqs(prompt, attachedImage, attachedDoc);
      return;
    }

    if (composerMode === "video" || (!attachedDoc && isVideoIntent(prompt))) {
      setComposerMode("auto");
      void generateVideo(prompt, attachedImage, videoRatio, videoDuration);
      return;
    }

    if (composerMode === "edit") {
      const targetImage = attachedImage || findLatestChatImage();
      if (!targetImage) {
        fileInputRef.current?.click();
        return;
      }
      setComposerMode("auto");
      void editImage(
        prompt || "Enhance lighting, clarity, and colors naturally",
        targetImage
      );
      if (attachedImage) setAttachedImage(null);
      return;
    }

    if (attachedImage && isImageEditIntent(prompt, true)) {
      void editImage(prompt, attachedImage);
      return;
    }

    if (
      !attachedImage &&
      !attachedDoc &&
      /\b(this|that|last|previous|ye|is)\s+(image|photo|pic|picture|tasveer)\b/i.test(
        prompt
      ) &&
      isImageEditIntent(prompt, true)
    ) {
      const latestImg = findLatestChatImage();
      if (latestImg) {
        void editImage(prompt, latestImg);
        return;
      }
    }

    if (
      composerMode === "image" ||
      (!attachedImage && !attachedDoc && isImageIntent(prompt))
    ) {
      setComposerMode("auto");
      void generateImage(prompt);
      return;
    }

    void sendMessage(prompt, attachedImage, attachedDoc);
  }

  useEffect(() => {
    submitFnRef.current = handleSubmit;
  });

  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((c) => c.title.toLowerCase().includes(q));
  }, [chats, chatSearch]);

  function toggleVoiceInput() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const speechWindow = window as WindowWithSpeech;
    const SpeechRec =
      speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;

    if (!SpeechRec) {
      alert("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = "en-US";
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    let finalTranscript = "";

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          finalTranscript += txt + " ";
        } else {
          interim += txt;
        }
      }
      const combined = (finalTranscript + interim).trim();
      setInput(combined);
      if (finalTranscript.trim()) {
        recognition.stop();
        setListening(false);
        submitFnRef.current(finalTranscript.trim());
      }
    };

    recognition.onerror = () => {
      setListening(false);
    };

    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  // Not signed in: show authentication screen.
  if (!user) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="brand-logo">
            <AstrionLogo size={32} />
            ASTRION
          </div>
          <p className="auth-subtitle">Intelligence without limits.</p>
          <h1>{register ? "Create your account" : "Welcome back"}</h1>
          <p className="muted">
            {register
              ? "Join the next generation of AI."
              : "Sign in to your AI workspace."}
          </p>

          <form onSubmit={handleAuth}>
            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              type="password"
              placeholder="Password (minimum 8 characters)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
            />
            <button className="primary-button" disabled={authLoading}>
              {authLoading
                ? "Please wait..."
                : register
                  ? "Create Account"
                  : "Sign In"}
            </button>
          </form>

          {authMessage && <p className="auth-message">{authMessage}</p>}

          <p className="switch-text">
            {register ? "Already have an account?" : "New to ASTRION?"}
            <button
              type="button"
              onClick={() => {
                setRegister(!register);
                setAuthMessage("");
              }}
            >
              {register ? "Sign in" : "Create account"}
            </button>
          </p>

          <InstallAppButton compact />
          <div className="legal-links-row">
            <Link href="/privacy">Privacy Policy</Link>
            <span>·</span>
            <Link href="/terms">Terms</Link>
            <span>·</span>
            <Link href="/delete-account">Delete Account</Link>
          </div>
          <ComplaintBox supabase={supabase} />
        </div>
      </main>
    );
  }

  const composerForm = (
    <form
      className="chatgpt-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (loading) {
          stopGeneration();
        } else {
          handleSubmit();
        }
      }}
    >
      {(attachedImage || attachedDoc || composerMode !== "auto") && (
        <div className="attached-chips">
          {composerMode !== "auto" && (
            <div className="attached-preview mode-chip">
              <span>
                {composerMode === "video"
                  ? "🎬 AI Video"
                  : composerMode === "image"
                    ? "🎨 Create Image"
                    : composerMode === "edit"
                      ? "🪄 Edit Image"
                      : composerMode === "website"
                        ? "🌐 Create Website & AI Tool"
                        : "☑ Live MCQs"}
              </span>
              {composerMode === "edit" && !attachedImage && (
                <button
                  type="button"
                  className="attached-studio-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  📎 Upload photo
                </button>
              )}
              {composerMode === "video" && (
                <div className="mini-ratio-switch">
                  {(["9:16", "16:9", "1:1"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`mini-ratio-btn ${videoRatio === r ? "active" : ""}`}
                      onClick={() => setVideoRatio(r)}
                    >
                      {r}
                    </button>
                  ))}
                  <div className="video-dur-control">
                    <span className="video-dur-label">1–20s:</span>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      step={1}
                      value={videoDuration}
                      onChange={(e) => setVideoDuration(Number(e.target.value))}
                      className="video-dur-slider"
                      aria-label="Video length from 1 to 20 seconds"
                    />
                    <span className="video-dur-value">{videoDuration}s</span>
                    {([1, 5, 10, 15, 20] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`mini-ratio-btn ${videoDuration === sec ? "active" : ""}`}
                        onClick={() => setVideoDuration(sec)}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                  <div className="video-dur-control">
                    <span className="video-dur-label">🎙 Voice:</span>
                    {(
                      [
                        { id: "auto", label: "Auto" },
                        { id: "hindi", label: "Hindi" },
                        { id: "english", label: "English" },
                        { id: "mute", label: "Silent" },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        className={`mini-ratio-btn ${videoVoice === v.id ? "active" : ""}`}
                        onClick={() => setVideoVoice(v.id)}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => setComposerMode("auto")}
                aria-label="Clear selected mode"
              >
                ×
              </button>
            </div>
          )}
          {attachedImage && (
            <div className="attached-preview">
              <img src={attachedImage} alt="Attached preview" />
              <span>Image attached</span>
              <button
                type="button"
                className="attached-studio-btn"
                onClick={() => setEditorImageUrl(attachedImage)}
                title="Open Image Studio (Crop, Filters, Mask, AI Edit)"
              >
                🎛 Studio
              </button>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                aria-label="Remove attached image"
              >
                ×
              </button>
            </div>
          )}
          {attachedDoc && (
            <div className="attached-preview">
              <span>📄 {attachedDoc.name}</span>
              <button
                type="button"
                onClick={() => setAttachedDoc(null)}
                aria-label="Remove attached document"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}

      <textarea
        ref={textareaRef}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onPaste={(e) => {
          const items = Array.from(e.clipboardData?.items || []);
          const imgItem = items.find((it) => it.type.startsWith("image/"));
          if (imgItem) {
            const file = imgItem.getAsFile();
            if (file) {
              e.preventDefault();
              void handleFilePicked(file);
            }
          }
        }}
        placeholder={
          composerMode === "video"
            ? "Describe your AI video (e.g. Sheru Bhai on bike, Gojo anime fight)..."
            : composerMode === "image"
              ? "Describe the image you want to create..."
              : composerMode === "edit"
                ? "Describe what to edit (e.g. change background to beach, add sunglasses)..."
                : composerMode === "mcqs"
                  ? "Enter topic or attach notes for Live MCQs test..."
                  : composerMode === "website"
                    ? "Describe any website or AI tool you want to build..."
                    : attachedImage
                      ? "Ask about this image or describe how to edit it..."
                      : "Ask anything"
        }
        rows={1}
        maxLength={12000}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            handleSubmit();
          }
        }}
      />

      <div className="chatgpt-composer-bar">
        <div className="plus-menu-anchor" ref={plusMenuRef}>
          <button
            type="button"
            className={`chatgpt-icon-btn ${plusMenuOpen ? "open" : ""}`}
            onClick={() => setPlusMenuOpen((v) => !v)}
            disabled={loading}
            title="Tools & attachments"
            aria-label="Tools & attachments"
            aria-expanded={plusMenuOpen}
          >
            ＋
          </button>

          {plusMenuOpen && (
            <div className="plus-popover" role="menu">
              <button
                type="button"
                className="plus-popover-item"
                role="menuitem"
                onClick={() => {
                  setPlusMenuOpen(false);
                  fileInputRef.current?.click();
                }}
              >
                <span className="plus-item-icon">📎</span>
                <span>Add photos &amp; files</span>
              </button>
              <button
                type="button"
                className={`plus-popover-item ${composerMode === "video" ? "active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setPlusMenuOpen(false);
                  if (!effectiveVideoPro) {
                    setCheckoutError("");
                    setUpgradeModalOpen(true);
                    return;
                  }
                  setComposerMode("video");
                  textareaRef.current?.focus();
                }}
              >
                <span className="plus-item-icon">🎬</span>
                <span>Create AI video · 1–20s</span>
                <span className={`plus-price-pill ${effectiveVideoPro ? "pro" : ""}`}>
                  {effectivePlan !== "free"
                    ? "PLUS"
                    : effectiveTrialActive
                      ? "TRIAL"
                      : "$5/mo"}
                </span>
              </button>
              <button
                type="button"
                className={`plus-popover-item ${composerMode === "image" ? "active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setComposerMode("image");
                  setPlusMenuOpen(false);
                  textareaRef.current?.focus();
                }}
              >
                <span className="plus-item-icon">🎨</span>
                <span>Create image</span>
              </button>
              <button
                type="button"
                className={`plus-popover-item ${composerMode === "edit" ? "active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setComposerMode("edit");
                  setPlusMenuOpen(false);
                  if (!attachedImage && !findLatestChatImage()) {
                    fileInputRef.current?.click();
                  } else {
                    textareaRef.current?.focus();
                  }
                }}
              >
                <span className="plus-item-icon">🪄</span>
                <span>Edit image</span>
              </button>
              <button
                type="button"
                className={`plus-popover-item ${activeView === "music" ? "active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setPlusMenuOpen(false);
                  setActiveView("music");
                }}
              >
                <span className="plus-item-icon">🎵</span>
                <span>Music Studio</span>
                <span className="plus-price-pill pro">50 🪙</span>
              </button>
              <button
                type="button"
                className={`plus-popover-item ${composerMode === "mcqs" ? "active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setComposerMode("mcqs");
                  setPlusMenuOpen(false);
                  textareaRef.current?.focus();
                }}
              >
                <span className="plus-item-icon">☑</span>
                <span>Live MCQs test</span>
              </button>
              <button
                type="button"
                className={`plus-popover-item ${activeView === "website" ? "active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setPlusMenuOpen(false);
                  if (!effectiveCanWebsite) {
                    setCheckoutError("");
                    setUpgradeModalOpen(true);
                    return;
                  }
                  setWebsiteError("");
                  setActiveView("website");
                }}
              >
                <span className="plus-item-icon">🌐</span>
                <span>Create website &amp; AI tool</span>
                <span className={`plus-price-pill ${effectiveCanWebsite ? "pro" : ""}`}>
                  {effectivePlan === "pro"
                    ? "PRO"
                    : effectiveTrialActive
                      ? "TRIAL"
                      : "PRO · $10"}
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="chatgpt-right-btns">
          <button
            type="button"
            className={`chatgpt-icon-btn ${listening ? "listening" : ""}`}
            onClick={toggleVoiceInput}
            disabled={loading}
            title="Voice input"
            aria-label="Voice input"
          >
            {listening ? "●" : "🎙"}
          </button>
          {loading ? (
            <button
              type="button"
              className="chatgpt-send-btn stop"
              onClick={stopGeneration}
              title="Stop generating"
              aria-label="Stop"
            >
              ■
            </button>
          ) : (
            <button
              type="submit"
              className="chatgpt-send-btn"
              disabled={!input.trim() && !attachedImage && !attachedDoc}
              aria-label="Send"
            >
              ↑
            </button>
          )}
        </div>
      </div>
    </form>
  );

  // Main application.
  return (
    <main className="app-shell">
      {sidebarOpen && (
        <button
          type="button"
          className="mobile-overlay"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close sidebar"
        />
      )}

      {giftModalOpen && canGiftTokens && (
        <div
          className="lightbox-overlay"
          onClick={() => setGiftModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pro-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="pro-modal-header">
              <span className="mcq-tag">OWNER TOKEN GIFTING</span>
              <button
                type="button"
                className="pro-modal-close"
                onClick={() => setGiftModalOpen(false)}
                aria-label="Close gift modal"
              >
                ×
              </button>
            </div>
            <h2>🎁 Gift Music Tokens</h2>
            <p className="pro-activation-hint" style={{ marginBottom: 12 }}>
              Send tokens (or unlimited ∞ tokens) to any registered user by
              email.
            </p>
            <form onSubmit={sendTokenGift} className="gift-modal-form">
              <label className="suno-field-label">Recipient Email</label>
              <input
                type="email"
                className="suno-style-input"
                value={giftEmail}
                onChange={(e) => setGiftEmail(e.target.value)}
                placeholder="user@gmail.com"
                required
              />

              <label className="suno-field-label">Quick Gift Amount</label>
              <div className="suno-genre-chips">
                {([50, 150, 500, 1000, 5000] as const).map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={`mini-ratio-btn ${!giftGrantInfinite && giftAmount === amt ? "active" : ""
                      }`}
                    onClick={() => {
                      setGiftGrantInfinite(false);
                      setGiftAmount(amt);
                    }}
                  >
                    +{amt} 🪙
                  </button>
                ))}
                <button
                  type="button"
                  className={`mini-ratio-btn ${giftGrantInfinite ? "active" : ""}`}
                  onClick={() => setGiftGrantInfinite((v) => !v)}
                >
                  ∞ Infinite
                </button>
              </div>

              {!giftGrantInfinite && (
                <>
                  <label className="suno-field-label">Custom Token Amount</label>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    className="suno-style-input"
                    value={giftAmount}
                    onChange={(e) => setGiftAmount(Number(e.target.value))}
                  />
                </>
              )}

              {giftError && <p className="pro-modal-error">{giftError}</p>}
              {giftFeedback && (
                <div className="complaint-feedback ok">{giftFeedback}</div>
              )}

              <button
                type="submit"
                className="primary-button"
                disabled={giftLoading}
              >
                {giftLoading
                  ? "Sending Gift..."
                  : giftGrantInfinite
                    ? "Grant ∞ Infinite Tokens"
                    : `Send +${giftAmount || 0} 🪙 Gift`}
              </button>
            </form>
          </div>
        </div>
      )}

      {upgradeModalOpen && (
        <div
          className="lightbox-overlay"
          onClick={() => setUpgradeModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pro-modal-card plans-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="pro-modal-header">
              <span className="mcq-tag">ASTRION PLANS</span>
              <button
                type="button"
                className="pro-modal-close"
                onClick={() => setUpgradeModalOpen(false)}
                aria-label="Close upgrade modal"
              >
                ×
              </button>
            </div>

            <h2>Choose Your ASTRION Plan</h2>
            <p className="plans-modal-sub">
              Unlock AI Video Making, Music Tokens, and the Multi-Language Website &amp; AI Tool Studio.
            </p>

            {effectivePlan === "free" && (
              <div className="trial-banner-box">
                {effectiveCanStartTrial ? (
                  <>
                    <div>
                      <strong>🎁 3-Day Free Trial Available</strong>
                      <p>
                        Try AI Video Making + Website &amp; AI Tool Studio free for 3 days — or upgrade to Plus / Pro below.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="token-claim-btn"
                      disabled={trialLoading}
                      onClick={() => void startFreeTrial()}
                    >
                      {trialLoading ? "Activating..." : "Start 3-Day Free Trial"}
                    </button>
                  </>
                ) : effectiveTrialActive ? (
                  <div>
                    <strong>
                      🎁 3-Day Free Trial Active ({formatTrialCountdown(effectiveTrialExpiresAt)})
                    </strong>
                    <p>
                      You currently have full trial access. Upgrade to Plus or Pro anytime to keep going after your trial!
                    </p>
                  </div>
                ) : (
                  <div>
                    <strong>Your 3-day free trial has ended</strong>
                    <p>
                      Buy ASTRION Plus ($5/mo) or ASTRION Pro ($10/mo) below to unlock Video &amp; Website creation.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="plans-grid">
              <div className={`plan-tier-card ${effectivePlan === "plus" ? "current" : ""}`}>
                <div className="plan-tier-head">
                  <span className="mcq-tag">ASTRION PLUS</span>
                  {effectivePlan === "plus" && (
                    <span className="plan-active-badge">Active</span>
                  )}
                </div>
                <div className="pro-price-row">
                  <strong>$5</strong>
                  <span>/ month</span>
                </div>
                <ul className="pro-feature-list">
                  <li>AI MP4 Video Generation (1s to 20s)</li>
                  <li>Ratios: 9:16 Reels, 16:9 YouTube, 1:1</li>
                  <li>Image-to-Video &amp; Google Flow Packs</li>
                  <li><strong>500 Music Tokens</strong> included (10 AI Songs)</li>
                </ul>
                {effectivePlan === "plus" ? (
                  <button type="button" className="admin-mini-btn" disabled>
                    Current Plan (Plus)
                  </button>
                ) : effectivePlan === "pro" ? (
                  <button type="button" className="admin-mini-btn" disabled>
                    Included in Pro
                  </button>
                ) : stripeConfigured ? (
                  <button
                    type="button"
                    className="primary-button"
                    disabled={checkoutPlanLoading !== null}
                    onClick={() => void startPlanCheckout("plus")}
                  >
                    {checkoutPlanLoading === "plus"
                      ? "Opening Checkout..."
                      : "Get ASTRION Plus — $5/mo"}
                  </button>
                ) : paymentUrl && isSafeCheckoutUrl(paymentUrl) ? (
                  <a
                    href={sanitizeClientUrl(paymentUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="primary-button pro-link-btn"
                  >
                    Pay $5/mo for Plus ↗
                  </a>
                ) : null}
              </div>

              <div className={`plan-tier-card featured ${effectivePlan === "pro" ? "current" : ""}`}>
                <div className="plan-tier-head">
                  <span className="mcq-tag">ASTRION PRO</span>
                  <span className="plan-active-badge">
                    {effectivePlan === "pro" ? "Active" : "BEST VALUE"}
                  </span>
                </div>
                <div className="pro-price-row">
                  <strong>$10</strong>
                  <span>/ month</span>
                </div>
                <ul className="pro-feature-list">
                  <li><strong>Create Websites &amp; AI Tools Studio</strong> (HTML, CSS, JS, PHP, Python, React, Node.js + .ZIP)</li>
                  <li><strong>AI Video Making Studio</strong> (1s–20s, All Ratios + Voice)</li>
                  <li><strong>1,000 Music Tokens</strong> included (20 AI Songs)</li>
                  <li>Priority Live Preview, Edit &amp; Full Exports</li>
                </ul>
                {effectivePlan === "pro" ? (
                  <button type="button" className="admin-mini-btn" disabled>
                    Current Plan (Pro)
                  </button>
                ) : stripeConfigured ? (
                  <button
                    type="button"
                    className="primary-button"
                    disabled={checkoutPlanLoading !== null}
                    onClick={() => void startPlanCheckout("pro")}
                  >
                    {checkoutPlanLoading === "pro"
                      ? "Opening Checkout..."
                      : "Upgrade to ASTRION Pro — $10/mo"}
                  </button>
                ) : paymentUrl && isSafeCheckoutUrl(paymentUrl) ? (
                  <a
                    href={sanitizeClientUrl(paymentUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="primary-button pro-link-btn"
                  >
                    Pay $10/mo for Pro ↗
                  </a>
                ) : null}
              </div>
            </div>

            {checkoutError && (
              <p className="pro-modal-error">{checkoutError}</p>
            )}

            <div className="pro-modal-actions">
              <div className="pro-activation-box">
                <p>
                  <strong>Account:</strong> {user.email}
                </p>
                <p className="pro-activation-hint">
                  Send your <strong>Plus ($5/mo)</strong> or <strong>Pro ($10/mo)</strong> payment &amp; account email
                  {supportEmail ? ` to ${supportEmail}` : " to Admin"} for instant activation.
                </p>
                <button
                  type="button"
                  className="admin-mini-btn"
                  onClick={() => {
                    if (user.email) {
                      void navigator.clipboard?.writeText(user.email);
                      setEmailCopied(true);
                      setTimeout(() => setEmailCopied(false), 1600);
                    }
                  }}
                >
                  {emailCopied ? "✓ Email Copied" : "Copy My Account Email"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {lightboxUrl && (
        <div
          className="lightbox-overlay"
          onClick={() => setLightboxUrl(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <img
              src={sanitizeClientUrl(lightboxUrl, { allowSvgDataUrl: true })}
              alt="Full preview"
            />
            <div className="lightbox-actions">
              <button
                type="button"
                className="download-image-btn"
                disabled={loading}
                onClick={() => {
                  const target = sanitizeClientUrl(lightboxUrl, {
                    allowSvgDataUrl: true,
                  });
                  setLightboxUrl(null);
                  if (target !== "#") setEditorImageUrl(target);
                }}
              >
                🪄 Edit Image
              </button>
              <a
                href={sanitizeClientUrl(lightboxUrl, { allowSvgDataUrl: true })}
                download="astrion-image.png"
                target="_blank"
                rel="noopener noreferrer"
                className="download-image-btn"
              >
                ↓ Download
              </a>
              <button
                type="button"
                className="download-image-btn"
                onClick={() => setLightboxUrl(null)}
              >
                × Close
              </button>
            </div>
          </div>
        </div>
      )}

      {editorImageUrl && (
        <ImageEditorModal
          src={editorImageUrl}
          disabled={loading}
          onClose={() => setEditorImageUrl(null)}
          onAiEdit={({ prompt, sourceImage, maskImage, aspectRatio }) => {
            setEditorImageUrl(null);
            setComposerMode("auto");
            void editImage(prompt, sourceImage, aspectRatio, maskImage);
          }}
          onUseInChat={(editedDataUrl) => {
            setEditorImageUrl(null);
            setAttachedImage(editedDataUrl);
            setComposerMode("edit");
            textareaRef.current?.focus();
          }}
        />
      )}

      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <AstrionLogo size={28} />
          ASTRION
        </div>

        <button type="button" className="new-chat" onClick={newChat}>
          ＋ New chat
        </button>

        <input
          type="search"
          className="sidebar-search"
          placeholder="Search chats..."
          value={chatSearch}
          onChange={(e) => setChatSearch(e.target.value)}
        />

        <div className="history-label">YOUR CHATS</div>

        <div className="chat-list">
          {filteredChats.map((chat) => (
            <div
              className={`chat-row ${currentChat === chat.id || openingChatId === chat.id ? "selected" : ""
                }`}
              key={chat.id}
            >
              <button
                type="button"
                className="chat-title"
                onClick={() => void openChat(chat.id)}
              >
                {openingChatId === chat.id ? `⏳ ${chat.title}` : chat.title}
              </button>
              <button
                type="button"
                className="delete-button"
                onClick={() => void deleteChat(chat.id)}
                aria-label="Delete conversation"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <InstallAppButton />

        <div className="account-area">
          <div className="account-avatar">
            {user.email?.[0]?.toUpperCase() || "A"}
          </div>
          <div className="account-email">
            <div>{user.email}</div>
            <button
              type="button"
              className={`plan-status-btn ${effectivePlan !== "free" || effectiveTrialActive ? "pro" : ""}`}
              onClick={() => {
                if (effectivePlan !== "pro") {
                  setCheckoutError("");
                  setUpgradeModalOpen(true);
                }
              }}
            >
              {effectivePlan === "pro"
                ? "👑 ASTRION Pro"
                : effectivePlan === "plus"
                  ? "⚡ ASTRION Plus · Get Pro"
                  : effectiveTrialActive
                    ? `🎁 Free Trial · ${formatTrialCountdown(effectiveTrialExpiresAt)}`
                    : effectiveCanStartTrial
                      ? "🎁 3-Day Free Trial / Plus · Pro"
                      : "✨ Upgrade Plus / Pro"}
            </button>
          </div>
          <button type="button" onClick={logout} className="logout-button">
            Log out ↗
          </button>
        </div>
      </aside>

      <section
        className={`main-panel ${dragging ? "drag-active" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDragging(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer?.files?.[0];
          if (file) void handleFilePicked(file);
        }}
      >
        <header className="topbar">
          <button
            className="menu-button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open sidebar"
          >
            ☰
          </button>
          <div className="topbar-brand">
            <AstrionLogo size={22} />
            ASTRION AI
          </div>

          <div className="topbar-right-group">
            <div className="token-wallet-bar">
              <span
                className="token-balance-pill"
                title={
                  isInfiniteTokens
                    ? "Unlimited tokens (Owner / VIP)"
                    : "50 tokens per AI song"
                }
              >
                🪙 {isInfiniteTokens ? "∞ Unlimited" : musicTokens}
              </span>
              {canGiftTokens && (
                <button
                  type="button"
                  className="token-claim-btn"
                  onClick={() => {
                    setGiftError("");
                    setGiftFeedback("");
                    setGiftModalOpen(true);
                  }}
                >
                  🎁 Gift Tokens
                </button>
              )}
              {!isInfiniteTokens &&
                (canClaimDaily ? (
                  <button
                    type="button"
                    className="token-claim-btn"
                    disabled={claimingTokens}
                    onClick={() => void claimDailyTokens()}
                  >
                    {claimingTokens ? "Claiming..." : "🎁 Claim 150 Daily"}
                  </button>
                ) : (
                  <span
                    className="token-claimed-pill"
                    title="Daily 150 tokens claimed today"
                  >
                    ✓ Claimed Today
                  </span>
                ))}
              {tokenNotice && (
                <span className="token-toast">{tokenNotice}</span>
              )}
            </div>
            <div className="status">
              <span />
              Online
            </div>
          </div>
        </header>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.txt,.md,.csv,.json,.js,.ts,.tsx,.jsx,.py,.html,.css,.sql"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            void handleFilePicked(file);
            e.target.value = "";
          }}
        />

        {openingChatId && (
          <div className="thinking" style={{ margin: "12px 24px 0" }}>
            <span className="thinking-dot" />
            Opening saved conversation...
          </div>
        )}

        {chatLoadError && (
          <div className="image-fallback-note" style={{ margin: "12px 24px 0" }}>
            {chatLoadError}
          </div>
        )}

        {activeView === "website" ? (
          <WebsiteStudio
            activePack={activeWebsitePack}
            activeChatId={activeWebsiteChatId}
            savedWebsites={studioWebsites}
            loading={websiteLoading}
            error={websiteError}
            onBackToChat={() => setActiveView("chat")}
            onResetBuilder={() => {
              setActiveWebsitePack(null);
              setActiveWebsiteChatId(null);
              setWebsiteError("");
            }}
            onLoadSaved={(item) => {
              setActiveWebsitePack(item.websitePack);
              setActiveWebsiteChatId(item.chatId);
              setWebsiteError("");
            }}
            onBuildWebsite={buildWebsiteInStudio}
          />
        ) : activeView === "music" ? (
          <section className="suno-studio-page">
            <div className="suno-studio-grid">
              <div className="suno-studio-form-card">
                <div className="suno-studio-top">
                  <div>
                    <span className="mcq-tag">ASTRION MUSIC STUDIO</span>
                    <h2>Create Your Song</h2>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <div className="suno-cost-chip">
                      {isInfiniteTokens ? "∞ Unlimited" : "50 🪙 / Song"}
                    </div>
                    <button
                      type="button"
                      className="admin-mini-btn"
                      onClick={() => setActiveView("chat")}
                    >
                      ← Back to Chat
                    </button>
                  </div>
                </div>

                <div className="suno-mode-toggle">
                  <button
                    type="button"
                    className={`mini-ratio-btn ${!studioCustomMode ? "active" : ""}`}
                    onClick={() => setStudioCustomMode(false)}
                  >
                    ✨ Simple (Prompt)
                  </button>
                  <button
                    type="button"
                    className={`mini-ratio-btn ${studioCustomMode ? "active" : ""}`}
                    onClick={() => setStudioCustomMode(true)}
                  >
                    🎛 Custom Lyrics &amp; Style
                  </button>
                </div>

                <label className="suno-field-label">
                  Song Idea / Command (e.g. &quot;make this song: romantic Urdu lofi&quot;)
                </label>
                <textarea
                  className="suno-studio-input"
                  value={studioPrompt}
                  onChange={(e) => setStudioPrompt(e.target.value)}
                  placeholder="Describe your song, vibe, story, or type 'make this song'..."
                  rows={3}
                  maxLength={2500}
                />

                <div className="suno-lyrics-toolbar">
                  <button
                    type="button"
                    className="download-image-btn"
                    disabled={studioLoadingMode !== null}
                    onClick={() => void generateMusic(studioPrompt, "lyrics")}
                  >
                    {studioLoadingMode === "lyrics"
                      ? "⏳ Writing Lyrics..."
                      : "✍ Make Lyrics"}
                  </button>
                  <span className="suno-hint-text">
                    Writes [Verse], [Chorus] &amp; style tags automatically
                  </span>
                </div>

                {(studioCustomMode || musicCustomLyrics.trim().length > 0) && (
                  <>
                    <label className="suno-field-label">Lyrics</label>
                    <textarea
                      className="suno-custom-lyrics"
                      value={musicCustomLyrics}
                      onChange={(e) => setMusicCustomLyrics(e.target.value)}
                      placeholder="[Intro]&#10;[Verse 1]&#10;Write or generate lyrics with 'Make Lyrics'..."
                      rows={6}
                      maxLength={4000}
                    />
                  </>
                )}

                <label className="suno-field-label">Style / Genre</label>
                <input
                  type="text"
                  className="suno-style-input"
                  value={musicStyle}
                  onChange={(e) => setMusicStyle(e.target.value)}
                  placeholder="e.g. Desi Pop, Lo-Fi Hip-Hop, Deep 808 Bass, 120 BPM"
                  maxLength={240}
                />
                <div className="suno-genre-chips">
                  {(
                    [
                      "Desi Pop",
                      "Lo-Fi Chill",
                      "Hip-Hop Rap",
                      "Romantic Acoustic",
                      "EDM / Phonk",
                      "Sufi / Qawwali",
                      "Rock",
                    ] as const
                  ).map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`mini-ratio-btn ${musicStyle === g ? "active" : ""}`}
                      onClick={() => setMusicStyle(musicStyle === g ? "" : g)}
                    >
                      {g}
                    </button>
                  ))}
                </div>

                <div className="suno-options-row">
                  <button
                    type="button"
                    className={`mini-ratio-btn ${!musicInstrumental ? "active" : ""}`}
                    onClick={() => setMusicInstrumental(false)}
                  >
                    🎤 Singing Vocals
                  </button>
                  <button
                    type="button"
                    className={`mini-ratio-btn ${musicInstrumental ? "active" : ""}`}
                    onClick={() => setMusicInstrumental(true)}
                  >
                    🎹 Instrumental Only
                  </button>
                  <div className="suno-dur-pills">
                    {([30, 45, 60] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`mini-ratio-btn ${musicDuration === sec ? "active" : ""}`}
                        onClick={() => setMusicDuration(sec)}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>

                {studioError && (
                  <div className="suno-studio-error">
                    <span>{studioError}</span>
                    {canClaimDaily && (
                      <button
                        type="button"
                        className="token-claim-btn"
                        disabled={claimingTokens}
                        onClick={() => void claimDailyTokens()}
                      >
                        🎁 Claim 150 Now
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  className="suno-create-primary"
                  disabled={
                    studioLoadingMode !== null ||
                    (!studioPrompt.trim() &&
                      !musicCustomLyrics.trim() &&
                      !musicStyle.trim())
                  }
                  onClick={() => void generateMusic(studioPrompt, "song")}
                >
                  {studioLoadingMode === "song"
                    ? "⏳ Producing Song & Vocals..."
                    : isInfiniteTokens
                      ? "🎵 Make This Song · ∞ Unlimited"
                      : "🎵 Make This Song · 50 Tokens"}
                </button>
              </div>

              <div className="suno-studio-library">
                <div className="suno-library-head">
                  <h3>Your Songs &amp; Lyrics ({studioTracks.length})</h3>
                  <span className="suno-hint-text">
                    Balance: 🪙 {isInfiniteTokens ? "∞ Unlimited" : `${musicTokens} tokens`}
                  </span>
                </div>

                {studioTracks.length === 0 ? (
                  <div className="suno-empty-library">
                    <p>
                      Claim your <strong>150 daily tokens</strong> at the top,
                      then type a song idea or click <strong>✍ Make Lyrics</strong>{" "}
                      followed by <strong>🎵 Make This Song · 50 Tokens</strong>!
                    </p>
                  </div>
                ) : (
                  <div className="suno-library-list">
                    {studioTracks.map((track, idx) => (
                      <GeneratedMusicCard
                        key={track.id}
                        audio={track.audio}
                        pack={track.musicPack}
                        index={idx}
                        disabled={studioLoadingMode !== null}
                        onMakeSong={(targetPack) =>
                          void generateMusic(
                            `Make this song: ${targetPack.title}`,
                            "song",
                            {
                              lyrics: targetPack.lyrics,
                              style: targetPack.styleTags,
                              instrumental: targetPack.instrumental,
                              duration: targetPack.duration,
                              chatId: track.chatId,
                            }
                          )
                        }
                        onRemix={(targetPack) => {
                          setStudioCustomMode(true);
                          setMusicStyle(targetPack.styleTags);
                          setMusicInstrumental(targetPack.instrumental);
                          setMusicDuration(targetPack.duration || 35);
                          setMusicCustomLyrics(targetPack.lyrics);
                          setStudioPrompt(targetPack.title);
                        }}
                        onRegenerate={() =>
                          void generateMusic(
                            track.musicPack.title,
                            track.audio ? "song" : "lyrics",
                            {
                              lyrics: track.musicPack.lyrics,
                              style: track.musicPack.styleTags,
                              instrumental: track.musicPack.instrumental,
                              duration: track.musicPack.duration,
                              chatId: track.chatId,
                            }
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        ) : messages.length === 0 ? (
          <section className="chatgpt-welcome">
            <h1>What can I help with?</h1>
            <div className="chatgpt-welcome-composer">{composerForm}</div>
            <div className="welcome-complaint-area">
              <ComplaintBox supabase={supabase} userEmail={user.email} />
            </div>
          </section>
        ) : (
          <>
            <section className="messages">
              {messages.map((message, index) => (
                <article
                  key={index}
                  className={`message ${message.role === "user" ? "user-message" : "assistant-message"
                    }`}
                >
                  {message.role === "assistant" && (
                    <div className="message-icon">
                      <AstrionLogo size={18} variant="mark" />
                    </div>
                  )}
                  <div className="message-body">
                    {message.role === "user" && message.image && (
                      <div className="uploaded-chat-image-wrap">
                        <img
                          src={message.image}
                          alt="Uploaded by user"
                          className="uploaded-chat-image clickable-image"
                          onClick={() => setLightboxUrl(message.image || null)}
                        />
                        <button
                          type="button"
                          className="uploaded-edit-btn"
                          disabled={loading}
                          onClick={() => setEditorImageUrl(message.image || null)}
                        >
                          🪄 Edit Image
                        </button>
                      </div>
                    )}
                    <div className="message-bubble">
                      <FormattedMessage content={message.content} />
                    </div>
                    {message.mcqs && (
                      <McqQuizCard
                        quiz={message.mcqs}
                        disabled={loading}
                        onMore={() =>
                          void generateMcqs(
                            `Create 5 more unique non-repeating MCQs on: ${message.mcqs?.title || "the same topic"
                            }`,
                            null,
                            null
                          )
                        }
                      />
                    )}
                    {message.role === "assistant" && message.image && (
                      <GeneratedImageCard
                        src={message.image}
                        alt={message.content || "Generated by ASTRION AI"}
                        index={index}
                        disabled={loading}
                        onZoom={(url) => setLightboxUrl(url)}
                        onEdit={() => setEditorImageUrl(message.image || null)}
                        onAnimate={() =>
                          void generateVideo(
                            `Animate smoothly: ${message.content.replace(/^(?:Generated|Edited) image for:\s*/i, "")}`,
                            message.image || null,
                            videoRatio,
                            videoDuration
                          )
                        }
                        onRegenerate={() => regenerateFromMessage(index)}
                      />
                    )}
                    {message.role === "assistant" && message.websitePack && (
                      <WebsiteCard
                        pack={message.websitePack}
                        disabled={loading}
                        onOpenInStudio={(pack) => {
                          setActiveWebsitePack(pack);
                          setActiveWebsiteChatId(currentChat);
                          setWebsiteError("");
                          setActiveView("website");
                        }}
                      />
                    )}
                    {message.role === "assistant" && message.musicPack && (
                      <GeneratedMusicCard
                        audio={message.audio}
                        pack={message.musicPack}
                        index={index}
                        disabled={loading}
                        onMakeSong={(targetPack) =>
                          void generateMusic(
                            `Make this song: ${targetPack.title}`,
                            "song",
                            {
                              lyrics: targetPack.lyrics,
                              style: targetPack.styleTags,
                              instrumental: targetPack.instrumental,
                              duration: targetPack.duration,
                            }
                          )
                        }
                        onRemix={(targetPack) => {
                          setActiveView("music");
                          setStudioCustomMode(true);
                          setMusicStyle(targetPack.styleTags);
                          setMusicInstrumental(targetPack.instrumental);
                          setMusicDuration(targetPack.duration || 35);
                          setMusicCustomLyrics(targetPack.lyrics);
                          setStudioPrompt(targetPack.title);
                        }}
                        onRegenerate={() => regenerateFromMessage(index)}
                      />
                    )}
                    {message.role === "assistant" &&
                      (message.video ||
                        message.keyframe ||
                        (message.clips && message.clips.length > 0) ||
                        message.videoPack) && (
                        <GeneratedVideoCard
                          video={message.video}
                          audio={message.audio}
                          keyframe={message.keyframe}
                          keyframes={message.keyframes}
                          clips={message.clips}
                          pack={message.videoPack}
                          index={index}
                          disabled={loading}
                          onRegenerate={() => regenerateFromMessage(index)}
                        />
                      )}
                    {message.role === "assistant" &&
                      !(streaming && index === messages.length - 1) && (
                        <div className="msg-actions">
                          <button
                            type="button"
                            className="msg-action-btn"
                            onClick={() => {
                              void navigator.clipboard?.writeText(message.content);
                              setCopiedMsgIndex(index);
                              setTimeout(() => setCopiedMsgIndex(null), 1500);
                            }}
                          >
                            {copiedMsgIndex === index ? "✓ Copied" : "Copy"}
                          </button>
                          <button
                            type="button"
                            className="msg-action-btn"
                            onClick={() => toggleSpeak(index, message.content)}
                          >
                            {speakingMsgIndex === index ? "⏹ Stop" : "🔊 Listen"}
                          </button>
                          <button
                            type="button"
                            className="msg-action-btn"
                            disabled={loading}
                            onClick={() => regenerateFromMessage(index)}
                          >
                            ↻ Regenerate
                          </button>
                        </div>
                      )}
                  </div>
                </article>
              ))}

              {loading && !streaming && (
                <div className="thinking">
                  <span className="thinking-dot" />
                  {loadingKind === "mcqs"
                    ? "Building your live MCQs test..."
                    : loadingKind === "website"
                      ? "Building your website & AI tool..."
                      : loadingKind === "video"
                        ? videoProgressText || "Creating AI video & Google Flow scenes..."
                        : loadingKind === "edit"
                          ? "Editing image..."
                          : loadingKind === "image"
                            ? "Creating image..."
                            : "Thinking..."}
                </div>
              )}

              <div ref={bottomRef} />
            </section>

            <div className="composer-area">
              {composerForm}
              <div className="footer-bottom-row">
                <p className="footer-note">
                  ASTRION AI can make mistakes. Check important info.{" "}
                  <Link href="/privacy" className="footer-legal-link">
                    Privacy
                  </Link>{" "}
                  ·{" "}
                  <Link href="/terms" className="footer-legal-link">
                    Terms
                  </Link>
                </p>
                <ComplaintBox supabase={supabase} userEmail={user.email} />
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
