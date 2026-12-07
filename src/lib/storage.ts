import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

export function getStorageRoot(): string {
  return process.env.STOCKMIND_STORAGE_DIR || path.join(process.cwd(), "storage");
}

export function ensureStorageDirs(): { originals: string; previews: string } {
  const root = getStorageRoot();
  const originals = path.join(root, "originals");
  const previews = path.join(root, "previews");
  fs.mkdirSync(originals, { recursive: true });
  fs.mkdirSync(previews, { recursive: true });
  return { originals, previews };
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Computes a 64-bit difference hash (dHash) over a 9x8 grayscale downsample.
 * Returns a 16-character hex string, or null if the buffer cannot be rasterized.
 */
export async function computeDHash(buffer: Buffer): Promise<string | null> {
  try {
    const { data } = await sharp(buffer, { limitInputPixels: 268402689 })
      .grayscale()
      .resize(9, 8, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    let bits = "";
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const left = data[y * 9 + x];
        const right = data[y * 9 + x + 1];
        bits += left > right ? "1" : "0";
      }
    }

    let hex = "";
    for (let i = 0; i < 64; i += 4) {
      hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
    return hex;
  } catch {
    return null;
  }
}

export interface StoredAssetFiles {
  originalPath: string;
  previewPath: string | null;
  thumbnailPath: string | null;
  width: number | null;
  height: number | null;
  megapixels: number | null;
  aspectRatio: string | null;
  colorSpace: string | null;
  hasAlpha: boolean | null;
  dhash: string | null;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function formatAspectRatio(w: number, h: number): string {
  if (w <= 0 || h <= 0) return "unknown";
  const d = gcd(w, h);
  return `${w / d}:${h / d}`;
}

export async function storeOriginalAndDerivatives(
  assetId: string,
  sanitizedFilename: string,
  detectedMime: string,
  buffer: Buffer
): Promise<StoredAssetFiles> {
  const { originals, previews } = ensureStorageDirs();
  const safeBase = path.basename(sanitizedFilename);
  const originalPath = path.join(originals, `${assetId}_${safeBase}`);

  // Original is written once and never modified.
  fs.writeFileSync(originalPath, buffer);

  let width: number | null = null;
  let height: number | null = null;
  let megapixels: number | null = null;
  let aspectRatio: string | null = null;
  let colorSpace: string | null = null;
  let hasAlpha: boolean | null = null;
  let previewPath: string | null = null;
  let thumbnailPath: string | null = null;
  let dhash: string | null = null;

  const isRasterOrSvg =
    detectedMime === "image/jpeg" ||
    detectedMime === "image/png" ||
    detectedMime === "image/webp" ||
    detectedMime === "image/svg+xml";

  if (isRasterOrSvg) {
    try {
      const image = sharp(buffer, { limitInputPixels: 268402689 });
      const meta = await image.metadata();
      width = meta.width ?? null;
      height = meta.height ?? null;
      if (width && height) {
        megapixels = Number(((width * height) / 1_000_000).toFixed(2));
        aspectRatio = formatAspectRatio(width, height);
      }
      colorSpace = meta.space ?? null;
      hasAlpha = meta.hasAlpha ?? null;

      // Generate WebP preview (max 1600px) and thumbnail (400px)
      const prevOut = path.join(previews, `${assetId}_preview.webp`);
      const thumbOut = path.join(previews, `${assetId}_thumb.webp`);

      await sharp(buffer, { limitInputPixels: 268402689 })
        .rotate()
        .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 86 })
        .toFile(prevOut);

      await sharp(buffer, { limitInputPixels: 268402689 })
        .rotate()
        .resize(420, 420, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 })
        .toFile(thumbOut);

      previewPath = prevOut;
      thumbnailPath = thumbOut;
      dhash = await computeDHash(buffer);
    } catch {
      // Non-fatal: preview generation failed for a malformed or complex file
    }
  }

  return {
    originalPath,
    previewPath,
    thumbnailPath,
    width,
    height,
    megapixels,
    aspectRatio,
    colorSpace,
    hasAlpha,
    dhash,
  };
}

export function deleteAssetFiles(
  originalPath: string | null,
  previewPath: string | null,
  thumbnailPath: string | null
): void {
  for (const p of [originalPath, previewPath, thumbnailPath]) {
    if (p && fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore individual unlink failures
      }
    }
  }
}
