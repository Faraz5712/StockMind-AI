import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { getDb, logAuditEvent } from "../db";
import { getStorageRoot } from "../storage";
import { getAssetById } from "./asset-service";

export const VECTOR_REPAIR_TOOL_VERSION = "stockmind-svg-repair-v1.0.0";

export interface VectorStructuralDetails {
  assetId: string;
  filename: string;
  format: string;
  parseable: boolean;
  inspectionLevel: "full_svg" | "pdf_metadata_and_artboard" | "eps_dsc_header" | "signature_only";
  viewBox: string | null;
  widthAttr: string | null;
  heightAttr: string | null;
  pathCount: number;
  shapeCount: number;
  textCount: number;
  embeddedRasterCount: number;
  clipPathCount: number;
  externalRefCount: number;
  opacityUsageCount: number;
  hasClosingSvgTag: boolean;
  pdfMetadata?: {
    pageCount: number;
    artboardPoints: string | null;
    creator: string | null;
    producer: string | null;
    title: string | null;
  };
  epsMetadata?: {
    boundingBox: string | null;
    hiResBoundingBox: string | null;
    creator: string | null;
    title: string | null;
    documentFonts: string | null;
  };
  repairs: Array<{
    id: string;
    derivativePath: string;
    toolVersion: string;
    changes: string[];
    createdAt: string;
  }>;
  limitationsNote: string;
}

export async function inspectVectorAsset(assetId: string): Promise<VectorStructuralDetails> {
  const asset = getAssetById(assetId);
  if (!asset) throw new Error("Asset not found.");

  const db = getDb();
  const repairRows = db
    .prepare(`SELECT * FROM vector_repairs WHERE asset_id = ? ORDER BY created_at DESC`)
    .all(assetId) as Record<string, unknown>[];

  const repairs = repairRows.map((r) => ({
    id: String(r.id),
    derivativePath: String(r.derivative_path),
    toolVersion: String(r.tool_version),
    changes: JSON.parse(String(r.changes_json || "[]")) as string[],
    createdAt: String(r.created_at),
  }));

  if (asset.detectedMime === "application/pdf" && fs.existsSync(asset.originalPath)) {
    try {
      const pdfBytes = fs.readFileSync(asset.originalPath);
      const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const pages = pdfDoc.getPages();
      const first = pages[0];
      const size = first ? first.getSize() : null;
      return {
        assetId: asset.id,
        filename: asset.originalFilename,
        format: asset.extension.toUpperCase() || "PDF",
        parseable: true,
        inspectionLevel: "pdf_metadata_and_artboard",
        viewBox: null,
        widthAttr: size ? `${Math.round(size.width)}pt` : null,
        heightAttr: size ? `${Math.round(size.height)}pt` : null,
        pathCount: 0,
        shapeCount: 0,
        textCount: 0,
        embeddedRasterCount: 0,
        clipPathCount: 0,
        externalRefCount: 0,
        opacityUsageCount: 0,
        hasClosingSvgTag: false,
        pdfMetadata: {
          pageCount: pages.length,
          artboardPoints: size ? `${Math.round(size.width)} × ${Math.round(size.height)} pt` : null,
          creator: pdfDoc.getCreator() || null,
          producer: pdfDoc.getProducer() || null,
          title: pdfDoc.getTitle() || null,
        },
        repairs,
        limitationsNote:
          "Verified PDF/AI page count, artboard dimensions, and document metadata via pdf-lib. Deep vector path/font-outline inspection requires Illustrator or Ghostscript.",
      };
    } catch {
      // Fall through to signature_only
    }
  }

  if (asset.detectedMime === "application/postscript" && fs.existsSync(asset.originalPath)) {
    const head = fs.readFileSync(asset.originalPath).subarray(0, 16384).toString("latin1");
    const bb = head.match(/^%%BoundingBox:\s*(.+)$/m)?.[1]?.trim() || null;
    const hbb = head.match(/^%%HiResBoundingBox:\s*(.+)$/m)?.[1]?.trim() || null;
    const creator = head.match(/^%%Creator:\s*(.+)$/m)?.[1]?.trim() || null;
    const title = head.match(/^%%Title:\s*(.+)$/m)?.[1]?.trim() || null;
    const fonts = head.match(/^%%DocumentFonts:\s*(.+)$/m)?.[1]?.trim() || null;

    return {
      assetId: asset.id,
      filename: asset.originalFilename,
      format: "EPS",
      parseable: true,
      inspectionLevel: "eps_dsc_header",
      viewBox: bb,
      widthAttr: null,
      heightAttr: null,
      pathCount: 0,
      shapeCount: 0,
      textCount: 0,
      embeddedRasterCount: 0,
      clipPathCount: 0,
      externalRefCount: 0,
      opacityUsageCount: 0,
      hasClosingSvgTag: false,
      epsMetadata: {
        boundingBox: bb,
        hiResBoundingBox: hbb,
        creator,
        title,
        documentFonts: fonts,
      },
      repairs,
      limitationsNote:
        "Parsed PostScript DSC header comments safely without executing PostScript. Full path/font-outline inspection requires Ghostscript or Illustrator.",
    };
  }

  if (asset.detectedMime !== "image/svg+xml" || !fs.existsSync(asset.originalPath)) {
    return {
      assetId: asset.id,
      filename: asset.originalFilename,
      format: asset.extension.toUpperCase() || asset.detectedMime,
      parseable: false,
      inspectionLevel: "signature_only",
      viewBox: null,
      widthAttr: null,
      heightAttr: null,
      pathCount: 0,
      shapeCount: 0,
      textCount: 0,
      embeddedRasterCount: 0,
      clipPathCount: 0,
      externalRefCount: 0,
      opacityUsageCount: 0,
      hasClosingSvgTag: false,
      repairs,
      limitationsNote:
        "Signature-verified only. Export an SVG or PDF-compatible copy for structural/artboard inspection.",
    };
  }

  const svg = fs.readFileSync(asset.originalPath, "utf8");
  const viewBoxMatch = svg.match(/viewBox\s*=\s*["']([^"']+)["']/i);
  const widthMatch = svg.match(/<svg[^>]*\bwidth\s*=\s*["']([^"']+)["']/i);
  const heightMatch = svg.match(/<svg[^>]*\bheight\s*=\s*["']([^"']+)["']/i);

  const pathCount = (svg.match(/<path\b/gi) || []).length;
  const shapeCount = (svg.match(/<(rect|circle|ellipse|polygon|polyline|line)\b/gi) || []).length;
  const textCount = (svg.match(/<text\b/gi) || []).length;
  const embeddedRasterCount = (svg.match(/<image\b/gi) || []).length;
  const clipPathCount = (svg.match(/<clipPath\b/gi) || []).length;
  const externalRefCount = (svg.match(/(href|xlink:href)\s*=\s*["']https?:/gi) || []).length;
  const opacityUsageCount = (svg.match(/\b(opacity|fill-opacity|stroke-opacity)\s*=/gi) || []).length;
  const hasClosingSvgTag = /<\/svg\s*>/i.test(svg);

  return {
    assetId: asset.id,
    filename: asset.originalFilename,
    format: "SVG",
    parseable: true,
    inspectionLevel: "full_svg",
    viewBox: viewBoxMatch?.[1] ?? null,
    widthAttr: widthMatch?.[1] ?? null,
    heightAttr: heightMatch?.[1] ?? null,
    pathCount,
    shapeCount,
    textCount,
    embeddedRasterCount,
    clipPathCount,
    externalRefCount,
    opacityUsageCount,
    hasClosingSvgTag,
    repairs,
    limitationsNote: "Verified deterministic SVG XML inspection. Originals are never modified.",
  };
}

export function createSafeSvgRepairCopy(assetId: string): {
  repairId: string;
  changes: string[];
  toolVersion: string;
} {
  const asset = getAssetById(assetId);
  if (!asset) throw new Error("Asset not found.");
  if (asset.detectedMime !== "image/svg+xml") {
    throw new Error("Safe automated repair is currently supported for SVG assets only.");
  }

  let svg = fs.readFileSync(asset.originalPath, "utf8");
  const changes: string[] = [];

  // 1. Strip XML comments / generator metadata
  const strippedComments = svg.replace(/<!--[\s\S]*?-->/g, "");
  if (strippedComments !== svg) {
    svg = strippedComments;
    changes.push("Removed non-essential XML comments/generator metadata.");
  }

  // 2. Add missing viewBox if width and height are numeric
  if (!/viewBox\s*=\s*["'][^"']+["']/i.test(svg)) {
    const wMatch = svg.match(/<svg[^>]*\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const hMatch = svg.match(/<svg[^>]*\bheight\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const w = wMatch ? wMatch[1] : String(asset.width || 1000);
    const h = hMatch ? hMatch[1] : String(asset.height || 1000);
    svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`);
    changes.push(`Added explicit viewBox="0 0 ${w} ${h}".`);
  }

  // 3. Remove empty <g></g> groups
  const noEmptyGroups = svg.replace(/<g[^>]*>\s*<\/g>/gi, "");
  if (noEmptyGroups !== svg) {
    svg = noEmptyGroups;
    changes.push("Cleaned empty <g> container groups.");
  }

  if (changes.length === 0) {
    changes.push("Created clean normalized derivative copy (no structural defects found).");
  }

  const derivDir = path.join(getStorageRoot(), "derivatives");
  fs.mkdirSync(derivDir, { recursive: true });
  const repairId = crypto.randomUUID();
  const outPath = path.join(derivDir, `${asset.id}_${repairId}_repaired.svg`);
  fs.writeFileSync(outPath, svg, "utf8");

  const db = getDb();
  db.prepare(
    `INSERT INTO vector_repairs (id, asset_id, derivative_path, tool_version, changes_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    repairId,
    asset.id,
    outPath,
    VECTOR_REPAIR_TOOL_VERSION,
    JSON.stringify(changes),
    new Date().toISOString()
  );

  logAuditEvent("vector_repair_created", "asset", asset.id, { repairId, changes });

  return { repairId, changes, toolVersion: VECTOR_REPAIR_TOOL_VERSION };
}
