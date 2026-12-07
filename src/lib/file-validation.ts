import path from "node:path";
import type { AssetKind } from "./types";

export interface FileValidationResult {
  valid: boolean;
  detectedMime: string;
  extension: string;
  assetKind: AssetKind;
  sanitizedFilename: string;
  error?: string;
  warnings: string[];
}

export const SUPPORTED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".svg",
  ".pdf",
  ".eps",
  ".ai",
]);

export function getMaxUploadBytes(): number {
  const mb = Number(process.env.STOCKMIND_MAX_UPLOAD_MB || "50");
  return (Number.isFinite(mb) && mb > 0 ? mb : 50) * 1024 * 1024;
}

export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName).replace(/[\x00-\x1f\x7f]/g, "");
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_{2,}/g, "_");
  return cleaned.length > 0 ? cleaned.slice(0, 180) : "asset";
}

export function detectMagicSignature(buffer: Buffer): {
  mime: string;
  kind: AssetKind;
  extHint: string;
} | null {
  if (buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", kind: "raster", extHint: ".jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: "image/png", kind: "raster", extHint: ".png" };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", kind: "raster", extHint: ".webp" };
  }

  // PDF (also Adobe Illustrator .ai saved with PDF compatibility): %PDF-
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { mime: "application/pdf", kind: "vector", extHint: ".pdf" };
  }

  // PostScript / EPS: %!PS-Adobe
  if (buffer.subarray(0, 4).toString("ascii") === "%!PS") {
    return { mime: "application/postscript", kind: "vector", extHint: ".eps" };
  }

  // SVG: UTF-8 text starting with <svg or <?xml ... <svg
  const headText = buffer.subarray(0, Math.min(buffer.length, 2048)).toString("utf8").trimStart();
  if (
    headText.startsWith("<svg") ||
    (headText.startsWith("<?xml") && headText.includes("<svg")) ||
    (headText.startsWith("<!DOCTYPE svg") && headText.includes("<svg"))
  ) {
    return { mime: "image/svg+xml", kind: "vector", extHint: ".svg" };
  }

  return null;
}

export function inspectSvgSafety(svgBuffer: Buffer): {
  safe: boolean;
  warnings: string[];
  criticalIssues: string[];
} {
  const content = svgBuffer.toString("utf8");
  const warnings: string[] = [];
  const criticalIssues: string[] = [];

  if (/<script[\s>]/i.test(content)) {
    criticalIssues.push("Embedded <script> tag detected in SVG; rejected for security.");
  }
  if (/\son[a-z]+\s*=/i.test(content)) {
    criticalIssues.push("Inline event handler attribute (e.g. onload/onclick) detected in SVG.");
  }
  if (/javascript:/i.test(content)) {
    criticalIssues.push("javascript: URI detected inside SVG.");
  }
  if (/<foreignObject[\s>]/i.test(content)) {
    warnings.push("SVG contains <foreignObject>, which most stock marketplaces reject.");
  }
  if (/(href|xlink:href)\s*=\s*["']https?:/i.test(content)) {
    warnings.push("SVG references external HTTP/HTTPS resources; marketplaces require self-contained vectors.");
  }

  return {
    safe: criticalIssues.length === 0,
    warnings,
    criticalIssues,
  };
}

export function validateUploadedFile(
  rawFilename: string,
  buffer: Buffer
): FileValidationResult {
  const sanitized = sanitizeFilename(rawFilename);
  const ext = path.extname(sanitized).toLowerCase();
  const warnings: string[] = [];

  if (buffer.length === 0) {
    return {
      valid: false,
      detectedMime: "application/octet-stream",
      extension: ext,
      assetKind: "unsupported",
      sanitizedFilename: sanitized,
      error: "Uploaded file is empty (0 bytes).",
      warnings,
    };
  }

  const maxBytes = getMaxUploadBytes();
  if (buffer.length > maxBytes) {
    return {
      valid: false,
      detectedMime: "application/octet-stream",
      extension: ext,
      assetKind: "unsupported",
      sanitizedFilename: sanitized,
      error: `File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      warnings,
    };
  }

  const magic = detectMagicSignature(buffer);
  if (!magic) {
    return {
      valid: false,
      detectedMime: "application/octet-stream",
      extension: ext,
      assetKind: "unsupported",
      sanitizedFilename: sanitized,
      error:
        "Unsupported or unrecognized file signature. Supported formats: JPEG, PNG, WebP, SVG, EPS, PDF/AI (PDF-compatible).",
      warnings,
    };
  }

  // Guard against spoofed extensions (e.g. executable or SVG renamed to .jpg)
  if (ext && SUPPORTED_EXTENSIONS.has(ext)) {
    if (magic.mime === "image/svg+xml" && ext !== ".svg") {
      return {
        valid: false,
        detectedMime: magic.mime,
        extension: ext,
        assetKind: "unsupported",
        sanitizedFilename: sanitized,
        error: `Extension ${ext} does not match detected SVG content.`,
        warnings,
      };
    }
    if (
      (magic.mime === "image/jpeg" || magic.mime === "image/png" || magic.mime === "image/webp") &&
      ext !== ".jpg" &&
      ext !== ".jpeg" &&
      ext !== ".png" &&
      ext !== ".webp"
    ) {
      return {
        valid: false,
        detectedMime: magic.mime,
        extension: ext,
        assetKind: "unsupported",
        sanitizedFilename: sanitized,
        error: `Extension ${ext} does not match detected ${magic.mime} content.`,
        warnings,
      };
    }
  }

  if (magic.mime === "image/svg+xml") {
    const svgCheck = inspectSvgSafety(buffer);
    warnings.push(...svgCheck.warnings);
    if (!svgCheck.safe) {
      return {
        valid: false,
        detectedMime: magic.mime,
        extension: ext || ".svg",
        assetKind: "vector",
        sanitizedFilename: sanitized,
        error: svgCheck.criticalIssues.join(" "),
        warnings,
      };
    }
  }

  if (ext === ".ai" && magic.mime === "application/pdf") {
    warnings.push(
      "Adobe Illustrator (.ai) file detected with PDF compatibility stream. Partial structural inspection is available; proprietary Illustrator layers cannot be parsed directly."
    );
  } else if (magic.mime === "application/postscript" || magic.mime === "application/pdf") {
    warnings.push(
      `${ext.toUpperCase()} vector/document accepted. Deep path/font inspection requires dedicated PostScript/PDF parser; basic signature and size checks are verified.`
    );
  }

  return {
    valid: true,
    detectedMime: magic.mime,
    extension: ext || magic.extHint,
    assetKind: magic.kind,
    sanitizedFilename: sanitized,
    warnings,
  };
}
