import path from "node:path";
import JSZip from "jszip";
import { validateUploadedFile, type FileValidationResult } from "./file-validation";

export const MAX_ZIP_ENTRIES = 50;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB
export const MAX_ZIP_COMPRESSION_RATIO = 100;

export interface ExtractedZipEntry {
  entryName: string;
  ok: boolean;
  buffer?: Buffer;
  validation?: FileValidationResult;
  error?: string;
}

export function isZipBuffer(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  return (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06)
  );
}

export function isSafeZipEntryPath(rawPath: string): boolean {
  if (!rawPath || rawPath.includes("\0")) return false;
  const normalized = rawPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return false;
  const parts = normalized.split("/");
  if (parts.some((p) => p === "..")) return false;
  return true;
}

export async function extractSafeZipEntries(zipBuffer: Buffer): Promise<{
  ok: boolean;
  entries: ExtractedZipEntry[];
  error?: string;
}> {
  if (!isZipBuffer(zipBuffer)) {
    return { ok: false, entries: [], error: "Invalid ZIP archive signature." };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBuffer);
  } catch {
    return { ok: false, entries: [], error: "Malformed or unreadable ZIP archive." };
  }

  const allFiles = Object.values(zip.files).filter(
    (f) => !f.dir && !f.name.startsWith("__MACOSX/") && !path.basename(f.name).startsWith("._")
  );

  if (allFiles.length === 0) {
    return { ok: false, entries: [], error: "ZIP archive contains no files." };
  }

  if (allFiles.length > MAX_ZIP_ENTRIES) {
    return {
      ok: false,
      entries: [],
      error: `ZIP exceeds maximum entry limit (${allFiles.length}/${MAX_ZIP_ENTRIES}).`,
    };
  }

  const results: ExtractedZipEntry[] = [];
  let totalBytes = 0;

  for (const entry of allFiles) {
    if (!isSafeZipEntryPath(entry.name)) {
      results.push({
        entryName: entry.name,
        ok: false,
        error: "Rejected unsafe archive entry path (path traversal detected).",
      });
      continue;
    }

    const buf = await entry.async("nodebuffer");
    totalBytes += buf.length;

    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        entries: results,
        error: `ZIP uncompressed size exceeds ${Math.round(
          MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024)
        )} MB limit.`,
      };
    }

    // Zip-bomb ratio guard for large entries
    if (
      buf.length > 10 * 1024 * 1024 &&
      zipBuffer.length > 0 &&
      buf.length / zipBuffer.length > MAX_ZIP_COMPRESSION_RATIO
    ) {
      results.push({
        entryName: entry.name,
        ok: false,
        error: "Rejected entry due to suspicious compression ratio (zip-bomb guard).",
      });
      continue;
    }

    const baseName = path.basename(entry.name.replace(/\\/g, "/"));
    const validation = validateUploadedFile(baseName, buf);
    if (!validation.valid) {
      results.push({
        entryName: baseName,
        ok: false,
        error: validation.error || "Unsupported or invalid file inside ZIP.",
      });
      continue;
    }

    results.push({
      entryName: baseName,
      ok: true,
      buffer: buf,
      validation,
    });
  }

  return { ok: true, entries: results };
}

export async function buildExportZipBuffer(files: Array<{ name: string; content: string | Buffer }>): Promise<Buffer> {
  const zip = new JSZip();
  for (const f of files) {
    zip.file(f.name, f.content);
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
