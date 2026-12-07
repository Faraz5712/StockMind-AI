import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { closeDbForTests, getDb } from "@/lib/db";
import { computeSha256, storeOriginalAndDerivatives } from "@/lib/storage";
import {
  buildExportZipBuffer,
  extractSafeZipEntries,
  isSafeZipEntryPath,
} from "@/lib/zip-utils";
import {
  enqueueBackgroundJob,
  getJobById,
  processNextQueuedJob,
  recoverStaleJobs,
} from "@/lib/services/worker-service";
import {
  computeVisualFeatureEmbedding,
  cosineSimilarity,
  findInternalDuplicates,
  saveAssetEmbedding,
} from "@/lib/similarity";
import {
  convertCurrencyAmount,
  refreshLiveFxRates,
} from "@/lib/services/fx-service";
import { inspectVectorAsset } from "@/lib/services/vector-lab-service";
import { extractTextFromScreenshot } from "@/lib/services/ocr-service";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stockmind-mf-test-"));

beforeEach(() => {
  closeDbForTests();
  const runDir = path.join(tmpRoot, `run-${Date.now()}-${Math.random()}`);
  fs.mkdirSync(runDir, { recursive: true });
  process.env.STOCKMIND_DB_PATH = path.join(runDir, "stockmind.db");
  process.env.STOCKMIND_STORAGE_DIR = runDir;
  delete process.env.GROQ_API_KEY;
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("ZIP Archive Security & Export Bundling", () => {
  it("extracts valid files, blocks path traversal & SVG scripts, and builds export ZIPs", async () => {
    expect(isSafeZipEntryPath("../../traversal.png")).toBe(false);
    expect(isSafeZipEntryPath("/etc/passwd")).toBe(false);
    expect(isSafeZipEntryPath("C:\\evil.png")).toBe(false);
    expect(isSafeZipEntryPath("folder/good.png")).toBe(true);

    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 20, g: 80, b: 140 } },
    })
      .png()
      .toBuffer();

    const zip = new JSZip();
    zip.file("good.png", png);
    zip.file("evil.svg", `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);

    const zipBuf = await zip.generateAsync({ type: "nodebuffer" });
    const res = await extractSafeZipEntries(zipBuf);

    expect(res.ok).toBe(true);
    expect(res.entries.find((e) => e.entryName === "good.png")?.ok).toBe(true);
    expect(res.entries.find((e) => e.entryName === "evil.svg")?.ok).toBe(false);

    const exportZip = await buildExportZipBuffer([
      { name: "meta.csv", content: "Filename,Title\ngood.png,Test" },
    ]);
    expect(exportZip.subarray(0, 2).toString("ascii")).toBe("PK");
  });
});

describe("Background Worker Queue & Restart Recovery", () => {
  it("recovers stale processing jobs after restart and completes queued analysis & metadata jobs", async () => {
    const png = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 50, g: 90, b: 130 } },
    })
      .png()
      .toBuffer();

    const assetId = crypto.randomUUID();
    const stored = await storeOriginalAndDerivatives(assetId, "worker.png", "image/png", png);
    const now = new Date().toISOString();

    getDb()
      .prepare(
        `INSERT INTO assets (
          id, user_id, original_filename, sanitized_filename, extension,
          detected_mime, asset_kind, file_size_bytes, width, height, megapixels,
          aspect_ratio, color_space, has_alpha, sha256, dhash, original_path,
          preview_path, thumbnail_path, status, created_at, updated_at
        ) VALUES (?, 'local-contributor', 'worker.png', 'worker.png', '.png',
          'image/png', 'raster', ?, 200, 200, 0.04, '1:1', 'srgb', 0, ?, ?, ?, ?, ?, 'uploaded', ?, ?)`
      )
      .run(
        assetId,
        png.length,
        computeSha256(png),
        stored.dhash,
        stored.originalPath,
        stored.previewPath,
        stored.thumbnailPath,
        now,
        now
      );

    const analyzeJob = enqueueBackgroundJob({ assetId, jobType: "analyze" });
    // Simulate crash mid-processing
    getDb()
      .prepare(`UPDATE jobs SET status = 'processing' WHERE id = ?`)
      .run(analyzeJob.id);

    const recovered = recoverStaleJobs();
    expect(recovered).toBe(1);
    expect(getJobById(analyzeJob.id)?.status).toBe("queued");

    const run1 = await processNextQueuedJob();
    expect(run1.processed).toBe(true);
    expect(run1.status).toBe("completed");
    expect(getJobById(analyzeJob.id)?.status).toBe("completed");

    const metaJob = enqueueBackgroundJob({
      assetId,
      jobType: "metadata",
      payload: { marketplaceId: "adobe_stock", language: "en" },
    });
    const run2 = await processNextQueuedJob();
    expect(run2.status).toBe("completed");
    expect(getJobById(metaJob.id)?.status).toBe("completed");
  });
});

describe("Local Visual Feature Embeddings", () => {
  it("computes 64-dim embeddings and detects semantic/visual similarity", async () => {
    const imgA = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 20, g: 120, b: 220 } },
    })
      .png()
      .toBuffer();
    const imgB = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 25, g: 125, b: 225 } },
    })
      .png()
      .toBuffer();

    const embA = await computeVisualFeatureEmbedding(imgA);
    const embB = await computeVisualFeatureEmbedding(imgB);
    expect(embA).toHaveLength(64);
    expect(embB).toHaveLength(64);
    expect(cosineSimilarity(embA!, embB!)!).toBeGreaterThan(0.98);

    const idA = crypto.randomUUID();
    const idB = crypto.randomUUID();
    const now = new Date().toISOString();
    const ins = getDb().prepare(
      `INSERT INTO assets (
        id, user_id, original_filename, sanitized_filename, extension,
        detected_mime, asset_kind, file_size_bytes, sha256, dhash, original_path,
        status, created_at, updated_at
      ) VALUES (?, 'local-contributor', ?, ?, '.png', 'image/png', 'raster', 100, ?, NULL, '/tmp/x', 'uploaded', ?, ?)`
    );
    ins.run(idA, "a.png", "a.png", "shaA", now, now);
    ins.run(idB, "b.png", "b.png", "shaB", now, now);
    saveAssetEmbedding(idA, embA!);
    saveAssetEmbedding(idB, embB!);

    const matches = findInternalDuplicates({
      id: idA,
      userId: "local-contributor",
      originalFilename: "a.png",
      sanitizedFilename: "a.png",
      extension: ".png",
      detectedMime: "image/png",
      assetKind: "raster",
      fileSizeBytes: 100,
      width: 200,
      height: 200,
      megapixels: 0.04,
      aspectRatio: "1:1",
      colorSpace: "srgb",
      hasAlpha: false,
      sha256: "shaA",
      dhash: null,
      originalPath: "/tmp/x",
      previewPath: null,
      thumbnailPath: null,
      status: "uploaded",
      createdAt: now,
      updatedAt: now,
    });
    expect(matches.length).toBe(1);
    expect(matches[0].matchType).toBe("visual_similarity");
  });
});

describe("Live FX Rates, PDF/EPS Parsing & OCR", () => {
  it("caches Frankfurter FX rates, converts currencies, and handles unavailable state honestly", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ base: "USD", date: "2026-12-05", rates: { EUR: 0.9, GBP: 0.8 } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockRejectedValueOnce(new Error("Offline"));

    const fresh = await refreshLiveFxRates("USD");
    expect(fresh.freshness).toBe("fresh");
    expect(convertCurrencyAmount(90, "EUR", "USD", fresh)).toBe(100);

    // Offline with cache -> stale fallback
    const stale = await refreshLiveFxRates("USD");
    expect(stale.freshness).toBe("stale");
    expect(convertCurrencyAmount(80, "GBP", "USD", stale)).toBe(100);
  });

  it("parses PDF artboard/pages via pdf-lib and EPS DSC headers safely", async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([800, 600]);
    pdfDoc.setCreator("StockMind Test");
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const pdfId = crypto.randomUUID();
    const storedPdf = await storeOriginalAndDerivatives(pdfId, "art.pdf", "application/pdf", pdfBytes);
    const now = new Date().toISOString();
    getDb()
      .prepare(
        `INSERT INTO assets (
          id, user_id, original_filename, sanitized_filename, extension,
          detected_mime, asset_kind, file_size_bytes, sha256, original_path,
          status, created_at, updated_at
        ) VALUES (?, 'local-contributor', 'art.pdf', 'art.pdf', '.pdf',
          'application/pdf', 'vector', ?, ?, ?, 'uploaded', ?, ?)`
      )
      .run(pdfId, pdfBytes.length, computeSha256(pdfBytes), storedPdf.originalPath, now, now);

    const pdfDetails = await inspectVectorAsset(pdfId);
    expect(pdfDetails.inspectionLevel).toBe("pdf_metadata_and_artboard");
    expect(pdfDetails.pdfMetadata?.pageCount).toBe(1);
    expect(pdfDetails.pdfMetadata?.artboardPoints).toBe("800 × 600 pt");

    const epsBytes = Buffer.from(
      "%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 600 400\n%%Creator: Illustrator\n%%EOF\n"
    );
    const epsId = crypto.randomUUID();
    const storedEps = await storeOriginalAndDerivatives(epsId, "vec.eps", "application/postscript", epsBytes);
    getDb()
      .prepare(
        `INSERT INTO assets (
          id, user_id, original_filename, sanitized_filename, extension,
          detected_mime, asset_kind, file_size_bytes, sha256, original_path,
          status, created_at, updated_at
        ) VALUES (?, 'local-contributor', 'vec.eps', 'vec.eps', '.eps',
          'application/postscript', 'vector', ?, ?, ?, 'uploaded', ?, ?)`
      )
      .run(epsId, epsBytes.length, computeSha256(epsBytes), storedEps.originalPath, now, now);

    const epsDetails = await inspectVectorAsset(epsId);
    expect(epsDetails.inspectionLevel).toBe("eps_dsc_header");
    expect(epsDetails.epsMetadata?.boundingBox).toBe("0 0 600 400");
  });

  it("handles empty OCR buffer safely", async () => {
    const res = await extractTextFromScreenshot(Buffer.alloc(0));
    expect(res.ok).toBe(false);
  });
});
