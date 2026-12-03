import { GoogleGenAI } from "@google/genai";

export type FlowchartNode = {
  label: string;
  detail?: string;
};

export type FlowchartBranch = {
  label: string;
  detail?: string;
  children: FlowchartNode[];
};

export type FlowchartSpec = {
  title: string;
  subtitle?: string;
  root: FlowchartNode;
  branches: FlowchartBranch[];
};

const BRANCH_PALETTE = [
  { header: "#4f46e5", bg: "#eef2ff", border: "#c7d2fe", text: "#1e1b4b" }, // Indigo
  { header: "#0d9488", bg: "#f0fdfa", border: "#99f6e4", text: "#134e4a" }, // Teal
  { header: "#d97706", bg: "#fffbeb", border: "#fde68a", text: "#78350f" }, // Amber
  { header: "#e11d48", bg: "#fff1f2", border: "#fecdd3", text: "#881337" }, // Rose
  { header: "#7c3aed", bg: "#f5f3ff", border: "#ddd6fe", text: "#4c1d95" }, // Violet
];

export function isFlowchartOrMindmapPrompt(prompt: string): boolean {
  return /\b(flow\s*chart|flowchart|mind\s*map|mindmap|org\s*chart|hierarchy\s*(?:chart|diagram)|block\s*diagram|tree\s*diagram|process\s*flow)\b/i.test(
    prompt
  );
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapLines(text: string, maxChars: number, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += " " + w;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function buildFallbackSpec(rawPrompt: string): FlowchartSpec {
  if (/\bbrain\b/i.test(rawPrompt)) {
    return {
      title: "Human Brain Flowchart",
      subtitle: "Major Divisions, Sub-Parts & Core Functions",
      root: {
        label: "Human Brain",
        detail: "Central Control Center (CNS)",
      },
      branches: [
        {
          label: "Forebrain",
          detail: "Thinking, memory & regulation",
          children: [
            { label: "Cerebrum", detail: "Memory, logic, speech & senses" },
            { label: "Thalamus", detail: "Sensory & motor relay hub" },
            { label: "Hypothalamus", detail: "Hunger, sleep, temp & hormones" },
          ],
        },
        {
          label: "Midbrain",
          detail: "Visual & auditory reflexes",
          children: [
            { label: "Tectum", detail: "Eye & sound reflex tracking" },
            { label: "Tegmentum", detail: "Movement & alertness pathways" },
          ],
        },
        {
          label: "Hindbrain",
          detail: "Balance, breathing & vital life",
          children: [
            { label: "Cerebellum", detail: "Balance, posture & coordination" },
            { label: "Pons", detail: "Sleep bridge & breathing signals" },
            { label: "Medulla Oblongata", detail: "Heartbeat, BP & breathing" },
          ],
        },
      ],
    };
  }

  const topic =
    rawPrompt
      .replace(/\b(give\s+me|create|make|draw|generate|show|a|an|the|of|for|flow\s*chart|flowchart|mind\s*map|mindmap)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim() || "Topic";

  return {
    title: `${topic} Flowchart`,
    subtitle: "Structured Overview & Process Flow",
    root: { label: topic, detail: "Core Concept" },
    branches: [
      {
        label: "1. Input / Foundation",
        detail: "Starting components",
        children: [
          { label: "Core Elements", detail: "Primary inputs & triggers" },
          { label: "Key Requirements", detail: "Initial conditions" },
        ],
      },
      {
        label: "2. Processing / Mechanism",
        detail: "How it works step by step",
        children: [
          { label: "Main Activity", detail: "Core transformation stage" },
          { label: "Control & Feedback", detail: "Regulation & balance" },
        ],
      },
      {
        label: "3. Output / Result",
        detail: "Final outcomes & impact",
        children: [
          { label: "Primary Output", detail: "Direct result produced" },
          { label: "Applications", detail: "Real-world role & benefits" },
        ],
      },
    ],
  };
}

function normalizeSpec(
  raw: Partial<FlowchartSpec>,
  fallback: FlowchartSpec
): FlowchartSpec {
  const branches = Array.isArray(raw.branches)
    ? raw.branches
        .slice(0, 5)
        .filter((b) => b && typeof b.label === "string" && b.label.trim())
        .map((b) => ({
          label: String(b.label).trim().slice(0, 42),
          detail: b.detail ? String(b.detail).trim().slice(0, 56) : undefined,
          children: Array.isArray(b.children)
            ? b.children
                .slice(0, 4)
                .filter((c) => c && typeof c.label === "string" && c.label.trim())
                .map((c) => ({
                  label: String(c.label).trim().slice(0, 40),
                  detail: c.detail
                    ? String(c.detail).trim().slice(0, 58)
                    : undefined,
                }))
            : [],
        }))
    : [];

  if (branches.length < 2) {
    return fallback;
  }

  return {
    title:
      typeof raw.title === "string" && raw.title.trim()
        ? raw.title.trim().slice(0, 64)
        : fallback.title,
    subtitle:
      typeof raw.subtitle === "string" && raw.subtitle.trim()
        ? raw.subtitle.trim().slice(0, 76)
        : fallback.subtitle,
    root: {
      label:
        typeof raw.root?.label === "string" && raw.root.label.trim()
          ? raw.root.label.trim().slice(0, 42)
          : fallback.root.label,
      detail:
        typeof raw.root?.detail === "string" && raw.root.detail.trim()
          ? raw.root.detail.trim().slice(0, 56)
          : fallback.root.detail,
    },
    branches,
  };
}

async function generateFlowchartSpec(
  rawPrompt: string,
  geminiKey: string,
  pollinationsKey: string
): Promise<FlowchartSpec> {
  const fallback = buildFallbackSpec(rawPrompt);
  const systemPrompt =
    'You create crisp educational flowcharts. Return ONLY valid JSON with shape: {"title": string, "subtitle": string, "root": {"label": string, "detail": string}, "branches": [{"label": string, "detail": string, "children": [{"label": string, "detail": string}]}]}. Include 3 to 4 main branches and 2 to 4 concise children per branch. Keep labels short (2-5 words) and details short (3-8 words) so they fit cleanly inside flowchart boxes. Never return markdown.';
  const userMsg = `Create an accurate, well-organized flowchart for: "${rawPrompt}"`;

  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    for (const model of [
      process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash",
    ]) {
      try {
        const res = await Promise.race([
          ai.models.generateContent({
            model,
            contents: userMsg,
            config: {
              systemInstruction: systemPrompt,
              responseMimeType: "application/json",
              temperature: 0.25,
              maxOutputTokens: 1200,
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Flowchart Gemini timeout")), 7000)
          ),
        ]);
        const text = res.text?.trim() || "";
        const match = text.match(/\{[\s\S]*\}/);
        if (match) {
          return normalizeSpec(JSON.parse(match[0]) as Partial<FlowchartSpec>, fallback);
        }
      } catch (err) {
        console.warn(`Flowchart model ${model} failed:`, err);
      }
    }
  }

  try {
    const endpoint = pollinationsKey
      ? "https://gen.pollinations.ai/v1/chat/completions"
      : "https://text.pollinations.ai/openai";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (pollinationsKey) {
      headers.Authorization = `Bearer ${pollinationsKey}`;
    }
    const polRes = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "openai",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMsg },
        ],
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (polRes.ok) {
      const data = (await polRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content?.trim() || "";
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        return normalizeSpec(JSON.parse(match[0]) as Partial<FlowchartSpec>, fallback);
      }
    }
  } catch (err) {
    console.warn("Pollinations flowchart spec fallback:", err);
  }

  return fallback;
}

function renderFlowchartSvg(spec: FlowchartSpec): string {
  const branchCount = spec.branches.length;
  const colW = branchCount >= 4 ? 290 : 340;
  const colGap = 28;
  const sidePad = 48;
  const width = Math.max(
    960,
    sidePad * 2 + branchCount * colW + (branchCount - 1) * colGap
  );

  const rootW = 340;
  const rootH = 82;
  const rootX = (width - rootW) / 2;
  const rootY = 104;

  const branchY = 236;
  const branchH = 78;
  const childStartY = 356;
  const childH = 74;
  const childGap = 16;

  const maxChildren = Math.max(
    1,
    ...spec.branches.map((b) => b.children.length)
  );
  const height = childStartY + maxChildren * (childH + childGap) + 56;

  const els: string[] = [];

  // Background + subtle dot grid
  els.push(
    `<rect width="${width}" height="${height}" fill="#f8fafc" rx="20" />`
  );
  els.push(
    `<defs>
      <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="1.1" fill="#cbd5e1" opacity="0.55" />
      </pattern>
      <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#475569" />
      </marker>
    </defs>`
  );
  els.push(`<rect width="${width}" height="${height}" fill="url(#grid)" rx="20" />`);

  // Header Title
  els.push(
    `<text x="${width / 2}" y="48" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="28" font-weight="800" fill="#0f172a">${escapeXml(
      spec.title
    )}</text>`
  );
  if (spec.subtitle) {
    els.push(
      `<text x="${width / 2}" y="76" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="14" font-weight="500" fill="#475569">${escapeXml(
        spec.subtitle
      )}</text>`
    );
  }

  // Root Node
  els.push(
    `<rect x="${rootX}" y="${rootY}" width="${rootW}" height="${rootH}" rx="14" fill="#1e1b4b" stroke="#4f46e5" stroke-width="2.5" />`
  );
  els.push(
    `<text x="${width / 2}" y="${rootY + 35}" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="19" font-weight="800" fill="#ffffff">${escapeXml(
      spec.root.label
    )}</text>`
  );
  if (spec.root.detail) {
    els.push(
      `<text x="${width / 2}" y="${rootY + 59}" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12.5" font-weight="500" fill="#c7d2fe">${escapeXml(
        spec.root.detail
      )}</text>`
    );
  }

  const totalColsWidth = branchCount * colW + (branchCount - 1) * colGap;
  const startX = (width - totalColsWidth) / 2;
  const railY = rootY + rootH + 24;

  // Trunk line from Root to horizontal rail
  els.push(
    `<line x1="${width / 2}" y1="${rootY + rootH}" x2="${width / 2}" y2="${railY}" stroke="#475569" stroke-width="2.5" />`
  );

  const firstCenter = startX + colW / 2;
  const lastCenter = startX + (branchCount - 1) * (colW + colGap) + colW / 2;
  if (branchCount > 1) {
    els.push(
      `<line x1="${firstCenter}" y1="${railY}" x2="${lastCenter}" y2="${railY}" stroke="#475569" stroke-width="2.5" />`
    );
  }

  spec.branches.forEach((branch, bIdx) => {
    const palette = BRANCH_PALETTE[bIdx % BRANCH_PALETTE.length];
    const colX = startX + bIdx * (colW + colGap);
    const colCenterX = colX + colW / 2;

    // Arrow from rail into Branch node
    els.push(
      `<line x1="${colCenterX}" y1="${railY}" x2="${colCenterX}" y2="${branchY - 4}" stroke="#475569" stroke-width="2.5" marker-end="url(#arrow)" />`
    );

    // Branch Card
    els.push(
      `<rect x="${colX}" y="${branchY}" width="${colW}" height="${branchH}" rx="12" fill="${palette.header}" />`
    );
    const branchLabelLines = wrapLines(branch.label, 26, 2);
    const labelStartY =
      branchLabelLines.length > 1 ? branchY + 26 : branchY + 34;
    branchLabelLines.forEach((line, lIdx) => {
      els.push(
        `<text x="${colCenterX}" y="${labelStartY + lIdx * 18}" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="16" font-weight="700" fill="#ffffff">${escapeXml(
          line
        )}</text>`
      );
    });
    if (branch.detail) {
      els.push(
        `<text x="${colCenterX}" y="${branchY + branchH - 15}" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11.5" font-weight="500" fill="#f1f5f9">${escapeXml(
          branch.detail.slice(0, 42)
        )}</text>`
      );
    }

    // Vertical spine down left side of child cards or straight down center
    if (branch.children.length > 0) {
      const spineX = colX + 18;
      const lastChildY =
        childStartY +
        (branch.children.length - 1) * (childH + childGap) +
        childH / 2;

      els.push(
        `<line x1="${colCenterX}" y1="${branchY + branchH}" x2="${colCenterX}" y2="${branchY + branchH + 18}" stroke="#64748b" stroke-width="2" />`
      );
      els.push(
        `<line x1="${colCenterX}" y1="${branchY + branchH + 18}" x2="${spineX}" y2="${branchY + branchH + 18}" stroke="#64748b" stroke-width="2" />`
      );
      els.push(
        `<line x1="${spineX}" y1="${branchY + branchH + 18}" x2="${spineX}" y2="${lastChildY}" stroke="#64748b" stroke-width="2" />`
      );

      branch.children.forEach((child, cIdx) => {
        const cardX = colX + 34;
        const cardW = colW - 38;
        const cardY = childStartY + cIdx * (childH + childGap);
        const midY = cardY + childH / 2;

        els.push(
          `<line x1="${spineX}" y1="${midY}" x2="${cardX - 4}" y2="${midY}" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)" />`
        );
        els.push(
          `<rect x="${cardX}" y="${cardY}" width="${cardW}" height="${childH}" rx="10" fill="${palette.bg}" stroke="${palette.border}" stroke-width="2" />`
        );

        const cTitleLines = wrapLines(child.label, 28, 2);
        const cTitleY = cTitleLines.length > 1 ? cardY + 23 : cardY + 29;
        cTitleLines.forEach((line, lIdx) => {
          els.push(
            `<text x="${cardX + 14}" y="${cTitleY + lIdx * 16}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="14" font-weight="700" fill="${palette.text}">${escapeXml(
              line
            )}</text>`
          );
        });

        if (child.detail) {
          const detailLines = wrapLines(child.detail, 36, 2);
          const detailStartY = cTitleLines.length > 1 ? cardY + 55 : cardY + 50;
          detailLines.forEach((line, lIdx) => {
            els.push(
              `<text x="${cardX + 14}" y="${detailStartY + lIdx * 13}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11.5" font-weight="500" fill="#475569">${escapeXml(
                line
              )}</text>`
            );
          });
        }
      });
    }
  });

  // Footer
  els.push(
    `<text x="${width - 24}" y="${height - 16}" text-anchor="end" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11" font-weight="600" fill="#94a3b8">ASTRION AI Flowchart</text>`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${els.join(
    ""
  )}</svg>`;
}

export async function generateFlowchartImageDataUrl(
  rawPrompt: string,
  geminiKey: string,
  pollinationsKey: string
): Promise<{ image: string; caption: string; provider: string }> {
  const spec = await generateFlowchartSpec(rawPrompt, geminiKey, pollinationsKey);
  const svg = renderFlowchartSvg(spec);
  const base64 = Buffer.from(svg, "utf8").toString("base64");
  return {
    image: `data:image/svg+xml;base64,${base64}`,
    caption: `Generated flowchart: ${spec.title}`,
    provider: "astrion:svg-flowchart",
  };
}
