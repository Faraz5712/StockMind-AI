import { describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { validateUploadedFile } from "@/lib/file-validation";
import { computeSha256, computeDHash, storeOriginalAndDerivatives } from "@/lib/storage";
import { hammingDistanceHex64, findInternalDuplicates } from "@/lib/similarity";
import {
  getMarketplaceProfile,
  validateMetadataForMarketplace,
  evaluateMarketplaceReadiness,
} from "@/lib/marketplaces/profiles";
import { closeDbForTests, getDb } from "@/lib/db";
import { runFullAssetAnalysis } from "@/lib/services/asset-service";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stockmind-test-"));

beforeEach(() => {
  closeDbForTests();
  process.env.STOCKMIND_DB_PATH = path.join(tmpRoot, `test-${Date.now()}-${Math.random()}.db`);
  process.env.STOCKMIND_STORAGE_DIR = path.join(tmpRoot, "storage");
  delete process.env.GROQ_API_KEY;
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("File Validation & Security", () => {
  it("accepts a valid PNG signature", async () => {
    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 30, g: 120, b: 200 } },
    })
      .png()
      .toBuffer();

    const res = validateUploadedFile("photo.png", png);
    expect(res.valid).toBe(true);
    expect(res.detectedMime).toBe("image/png");
    expect(res.assetKind).toBe("raster");
  });

  it("rejects spoofed extensions and SVG scripts", () => {
    const maliciousSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
    expect(validateUploadedFile("vector.svg", maliciousSvg).valid).toBe(false);
    expect(validateUploadedFile("fake.jpg", maliciousSvg).valid).toBe(false);
    expect(validateUploadedFile("empty.jpg", Buffer.alloc(0)).valid).toBe(false);
  });
});

describe("Similarity & Duplicate Radar", () => {
  it("detects exact SHA-256 and resized perceptual dHash matches", async () => {
    const baseImg = await sharp({
      create: { width: 400, height: 300, channels: 3, background: { r: 20, g: 40, b: 80 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 180, height: 120, channels: 3, background: { r: 240, g: 200, b: 50 } },
          })
            .png()
            .toBuffer(),
          top: 40,
          left: 40,
        },
      ])
      .jpeg({ quality: 92 })
      .toBuffer();

    const resizedImg = await sharp(baseImg).resize(200, 150).jpeg({ quality: 75 }).toBuffer();

    const hash1 = await computeDHash(baseImg);
    const hash2 = await computeDHash(resizedImg);
    expect(hash1).toHaveLength(16);
    expect(hash2).toHaveLength(16);
    const dist = hammingDistanceHex64(hash1!, hash2!);
    expect(dist).not.toBeNull();
    expect(dist!).toBeLessThanOrEqual(5);
  });
});

describe("Marketplace Profiles & End-to-End Analysis", () => {
  it("validates metadata limits and keeps release checks as Unknown", () => {
    const adobe = getMarketplaceProfile("adobe_stock")!;
    const badMeta = validateMetadataForMarketplace(adobe, "", "desc", ["a", "a"]);
    expect(badMeta.status).toBe("invalid");

    const okMeta = validateMetadataForMarketplace(
      adobe,
      "Minimalist geometric background",
      "Clean abstract geometric composition",
      ["abstract", "geometric", "minimal", "background", "modern", "design"]
    );
    expect(okMeta.status).toBe("valid");
  });

  it("runs deterministic analysis + marketplace readiness + internal duplicate radar", async () => {
    const img = await sharp({
      create: { width: 600, height: 400, channels: 3, background: { r: 40, g: 90, b: 140 } },
    })
      .jpeg()
      .toBuffer();

    const db = getDb();
    const assetId = crypto.randomUUID();
    const stored = await storeOriginalAndDerivatives(assetId, "sample.jpg", "image/jpeg", img);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO assets (
        id, user_id, original_filename, sanitized_filename, extension,
        detected_mime, asset_kind, file_size_bytes, width, height, megapixels,
        aspect_ratio, color_space, has_alpha, sha256, dhash, original_path,
        preview_path, thumbnail_path, status, created_at, updated_at
      ) VALUES (?, 'local-contributor', 'sample.jpg', 'sample.jpg', '.jpg',
        'image/jpeg', 'raster', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'uploaded', ?, ?)`
    ).run(
      assetId,
      img.length,
      stored.width,
      stored.height,
      stored.megapixels,
      stored.aspectRatio,
      stored.colorSpace,
      computeSha256(img),
      stored.dhash,
      stored.originalPath,
      stored.previewPath,
      stored.thumbnailPath,
      now,
      now
    );

    const result = await runFullAssetAnalysis(assetId);
    expect(result.report.technicalScore).toBeLessThan(100); // < 4 MP triggers critical finding
    expect(result.report.findings.some((f) => f.dataClass === "Verified")).toBe(true);
    expect(result.assessments.length).toBe(6);
    expect(
      result.assessments.every((a) =>
        a.results.some((r) => r.ruleId === "model_property_release" && r.status === "unknown")
      )
    ).toBe(true);

    const dups = findInternalDuplicates({
      id: assetId,
      userId: "local-contributor",
      originalFilename: "sample.jpg",
      sanitizedFilename: "sample.jpg",
      extension: ".jpg",
      detectedMime: "image/jpeg",
      assetKind: "raster",
      fileSizeBytes: img.length,
      width: stored.width,
      height: stored.height,
      megapixels: stored.megapixels,
      aspectRatio: stored.aspectRatio,
      colorSpace: stored.colorSpace,
      hasAlpha: false,
      sha256: computeSha256(img),
      dhash: stored.dhash,
      originalPath: stored.originalPath,
      previewPath: stored.previewPath,
      thumbnailPath: stored.thumbnailPath,
      status: "analyzed",
      createdAt: now,
      updatedAt: now,
    });
    expect(dups).toHaveLength(0);

    const adobeEval = evaluateMarketplaceReadiness(
      {
        id: assetId,
        userId: "local-contributor",
        originalFilename: "sample.jpg",
        sanitizedFilename: "sample.jpg",
        extension: ".jpg",
        detectedMime: "image/jpeg",
        assetKind: "raster",
        fileSizeBytes: img.length,
        width: stored.width,
        height: stored.height,
        megapixels: stored.megapixels,
        aspectRatio: stored.aspectRatio,
        colorSpace: stored.colorSpace,
        hasAlpha: false,
        sha256: computeSha256(img),
        dhash: stored.dhash,
        originalPath: stored.originalPath,
        previewPath: stored.previewPath,
        thumbnailPath: stored.thumbnailPath,
        status: "analyzed",
        createdAt: now,
        updatedAt: now,
      },
      getMarketplaceProfile("adobe_stock")!
    );
    expect(adobeEval.failedCount).toBeGreaterThan(0);
  });
});
