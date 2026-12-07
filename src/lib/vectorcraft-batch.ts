export type ArtboardUnit =
  | "Pixels"
  | "Points"
  | "Inches"
  | "Millimeters"
  | "Centimeters"
  | "Picas";

export type PlacementMode = "center" | "fit" | "fill";

export type BatchExportFormat = "svg" | "pdf" | "eps" | "png" | "jpg" | "webp";

export type BatchWorkflowKind =
  | "none"
  | "saved_action"
  | "image_trace_expand"
  | "image_trace"
  | "expand_artwork";

export interface ArtboardSetupConfig {
  width: number;
  height: number;
  unit: ArtboardUnit;
  placement: PlacementMode;
}

export interface ParsedVcActionItem {
  name: string;
  stepCount: number;
}

export interface ParsedVcActionSet {
  setName: string;
  actions: ParsedVcActionItem[];
}

export interface LiveOption2Job {
  jobId: string;
  items: Array<{ assetId: string; filename: string; sizeBytes: number }>;
  artboardWidth: number;
  artboardHeight: number;
  artboardUnit: ArtboardUnit;
  placementMode: PlacementMode;
  workflowKind: BatchWorkflowKind;
  tracePreset: string;
  savedActionSet: { name: string; rawVcactions: string } | null;
  savedActionName: string;
  preserveBaseName: boolean;
  formats: BatchExportFormat[];
  rasterOptions?: {
    sizingMode: "dimensions" | "resolution";
    width: number;
    height: number;
    ppi: number;
    quality: number;
    background: "transparent" | "white" | "black";
  };
  marketplaceId: string;
  language: string;
  omitDescription?: boolean;
}

export const VECTORCRAFT_LIMITS = {
  maxFileBytes: 50 * 1024 * 1024, // Matches STOCKMIND_MAX_UPLOAD_MB default (50 MB) & WASM transfer limit
  maxArtboardPoints: 3_999_856,
  maxObjectBoundsPoints: 1_000_000,
  minObjectBoundsPoints: 0.001,
  maxActionFileBytes: 8 * 1024 * 1024,
  maxActionsPerSet: 1_000,
  maxStepsPerAction: 10_000,
  recommendedBatchTotalWarningBytes: 250 * 1024 * 1024,
} as const;

export const VECTOR_FORMATS: BatchExportFormat[] = ["svg", "pdf", "eps"];
export const RASTER_FORMATS: BatchExportFormat[] = ["png", "jpg", "webp"];

export function isVectorFormat(format: BatchExportFormat): boolean {
  return format === "svg" || format === "pdf" || format === "eps";
}

export function isRasterFormat(format: BatchExportFormat): format is "png" | "jpg" | "webp" {
  return format === "png" || format === "jpg" || format === "webp";
}

export function toPoints(value: number, unit: ArtboardUnit): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Artboard dimension must be a positive number.");
  }
  switch (unit) {
    case "Points":
    case "Pixels":
      return value;
    case "Inches":
      return value * 72;
    case "Picas":
      return value * 12;
    case "Millimeters":
      return (value * 72) / 25.4;
    case "Centimeters":
      return (value * 720) / 25.4;
  }
}

export function validateArtboardConfig(config: ArtboardSetupConfig): {
  widthPt: number;
  heightPt: number;
} {
  const widthPt = toPoints(config.width, config.unit);
  const heightPt = toPoints(config.height, config.unit);
  if (
    widthPt > VECTORCRAFT_LIMITS.maxArtboardPoints ||
    heightPt > VECTORCRAFT_LIMITS.maxArtboardPoints
  ) {
    throw new Error(
      `Artboard exceeds VectorCraft's maximum ${VECTORCRAFT_LIMITS.maxArtboardPoints.toLocaleString()} pt limit.`
    );
  }
  return { widthPt, heightPt };
}

export function computePlacementBounds({
  artboardWidthPt,
  artboardHeightPt,
  itemWidthPt,
  itemHeightPt,
  mode,
}: {
  artboardWidthPt: number;
  artboardHeightPt: number;
  itemWidthPt: number;
  itemHeightPt: number;
  mode: PlacementMode;
}): {
  shouldResize: boolean;
  targetWidthPt: number;
  targetHeightPt: number;
} {
  if (
    !Number.isFinite(artboardWidthPt) ||
    !Number.isFinite(artboardHeightPt) ||
    artboardWidthPt <= 0 ||
    artboardHeightPt <= 0
  ) {
    throw new Error("Artboard dimensions must be positive.");
  }
  if (
    !Number.isFinite(itemWidthPt) ||
    !Number.isFinite(itemHeightPt) ||
    itemWidthPt <= 0 ||
    itemHeightPt <= 0
  ) {
    throw new Error("Placed artwork has invalid dimensions.");
  }

  if (mode === "center") {
    return {
      shouldResize: false,
      targetWidthPt: itemWidthPt,
      targetHeightPt: itemHeightPt,
    };
  }

  const scaleX = artboardWidthPt / itemWidthPt;
  const scaleY = artboardHeightPt / itemHeightPt;
  const scale = mode === "fit" ? Math.min(scaleX, scaleY) : Math.max(scaleX, scaleY);

  const targetWidthPt = Math.max(
    VECTORCRAFT_LIMITS.minObjectBoundsPoints,
    Math.min(VECTORCRAFT_LIMITS.maxObjectBoundsPoints, itemWidthPt * scale)
  );
  const targetHeightPt = Math.max(
    VECTORCRAFT_LIMITS.minObjectBoundsPoints,
    Math.min(VECTORCRAFT_LIMITS.maxObjectBoundsPoints, itemHeightPt * scale)
  );

  return {
    shouldResize: true,
    targetWidthPt,
    targetHeightPt,
  };
}

/**
 * Parses a VectorCraft `.vcactions` action-set export safely without eval.
 * Supports VectorCraft's JSON action-set format as well as AIA-like key-value headers.
 */
export function parseVcActionsText(rawText: string, fallbackSetName = "Imported Actions"): ParsedVcActionSet {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    throw new Error("Action set file is empty.");
  }
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > VECTORCRAFT_LIMITS.maxActionFileBytes) {
    throw new Error("Action set exceeds VectorCraft's 8 MiB limit.");
  }

  const trimmed = rawText.trim();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Could not parse .vcactions JSON.");
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Invalid .vcactions object.");
    }
    const obj = parsed as Record<string, unknown>;
    const setName =
      typeof obj.name === "string" && obj.name.trim()
        ? obj.name.trim()
        : typeof obj.set === "string" && obj.set.trim()
        ? obj.set.trim()
        : fallbackSetName;

    const rawActions = Array.isArray(obj.actions)
      ? obj.actions
      : Array.isArray(obj.items)
      ? obj.items
      : [];

    const actions: ParsedVcActionItem[] = [];
    for (const entry of rawActions) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const actionName =
        typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : "";
      if (!actionName) continue;
      const steps = Array.isArray(rec.steps)
        ? rec.steps.length
        : Array.isArray(rec.commands)
        ? rec.commands.length
        : typeof rec.stepCount === "number"
        ? rec.stepCount
        : 0;
      actions.push({ name: actionName, stepCount: steps });
    }

    if (actions.length > VECTORCRAFT_LIMITS.maxActionsPerSet) {
      throw new Error("Action set exceeds VectorCraft's 1,000-action limit.");
    }
    return { setName, actions };
  }

  // Fallback for text/AIA-style action definitions: look for /name [ ... ] or action-N lines
  const actions: ParsedVcActionItem[] = [];
  let setName = fallbackSetName;
  const setMatch = trimmed.match(/\/name\s+\[?\s*\d*\s*([^\n\]]+)/i);
  if (setMatch?.[1]) {
    setName = setMatch[1].replace(/^["']|["']$/g, "").trim() || fallbackSetName;
  }
  const actionRegex = /\/action-\d+[\s\S]*?\/name\s+\[?\s*\d*\s*([^\n\]]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = actionRegex.exec(trimmed)) !== null) {
    const nm = m[1].replace(/^["']|["']$/g, "").trim();
    if (nm) actions.push({ name: nm, stepCount: 0 });
  }

  return { setName, actions };
}

export function buildBatchOutputFilename({
  originalFilename,
  actionLabel,
  format,
  index,
  preserveBaseName = true,
}: {
  originalFilename: string;
  actionLabel: string;
  format: BatchExportFormat;
  index: number;
  preserveBaseName?: boolean;
}): string {
  const stem =
    originalFilename
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "") || `artwork_${index + 1}`;
  if (preserveBaseName) {
    return `${stem}.${format}`;
  }
  const slug = actionLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = slug && slug !== "none" ? `-${slug}` : "-batch";
  return `${stem}${suffix}.${format}`;
}
