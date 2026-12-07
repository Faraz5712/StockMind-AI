import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDbForTests, getDb } from "@/lib/db";
import { computeSha256, storeOriginalAndDerivatives } from "@/lib/storage";
import { createRasterExportRequest, readVectorCraftArtboardSize } from "@/lib/vectorcraft-export";
import {
  deleteVectorCraftAction,
  deleteVectorCraftActionSet,
  getVectorCraftProjectRevision,
  listVectorCraftActionSets,
  listVectorCraftAssetEdits,
  listVectorCraftProjects,
  saveVectorCraftActionSet,
  saveVectorCraftArtwork,
  saveVectorCraftProject,
} from "@/lib/services/vectorcraft-service";
import {
  buildBatchOutputFilename,
  computePlacementBounds,
  parseVcActionsText,
  toPoints,
  validateArtboardConfig,
} from "@/lib/vectorcraft-batch";
import { prepareVectorCraftActionSetForPlayback } from "@/lib/vectorcraft-runner";

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stockmind-vectorcraft-"));

beforeEach(() => {
  closeDbForTests();
  process.env.STOCKMIND_DB_PATH = path.join(tempRoot, `test-${crypto.randomUUID()}.db`);
  process.env.STOCKMIND_STORAGE_DIR = path.join(tempRoot, crypto.randomUUID());
  delete process.env.STOCKMIND_MAX_UPLOAD_MB;
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe("VectorCraft export adapter", () => {
  it("fits raster output within custom pixel bounds while preserving artboard proportions", () => {
    const request = createRasterExportRequest({
      artboardIndex: 1,
      artboardSize: readVectorCraftArtboardSize(
        { artboards: [{ width: 100, height: 100 }, { width: 300, height: 200 }] },
        1
      ),
      format: "png",
      sizingMode: "dimensions",
      width: 1200,
      height: 1200,
      ppi: 300,
      quality: 90,
      background: "transparent",
    });

    expect(request.command).toBe("document.exportForScreens");
    expect(request.params).toEqual({
      artboard: 1,
      formats: [{ format: "png", width: 1200, background: "transparent" }],
    });
    expect(request.pixelWidth).toBe(1200);
    expect(request.pixelHeight).toBe(800);
  });

  it("uses PPI rather than pixel bounds in resolution mode", () => {
    const request = createRasterExportRequest({
      artboardIndex: 0,
      artboardSize: { width: 300, height: 200 },
      format: "jpg",
      sizingMode: "resolution",
      width: 1200,
      height: 800,
      ppi: 144,
      quality: 85,
      background: "white",
    });

    expect(request.params.formats[0]).toEqual({
      format: "jpg",
      ppi: 144,
      quality: 85,
      background: "white",
    });
    expect(request.pixelWidth).toBe(600);
    expect(request.pixelHeight).toBe(400);
  });

  it("rejects raster exports above the pixel safety limit", () => {
    expect(() => createRasterExportRequest({
      artboardIndex: 0,
      artboardSize: { width: 1000, height: 1000 },
      format: "webp",
      sizingMode: "dimensions",
      width: 5_200,
      height: 5_200,
      ppi: 300,
      quality: 90,
      background: "white",
    })).toThrow(/25-megapixel safety limit/i);
  });

  it("enables lossy WebP when applying a quality setting", () => {
    const request = createRasterExportRequest({
      artboardIndex: 0,
      artboardSize: { width: 100, height: 50 },
      format: "webp",
      sizingMode: "dimensions",
      width: 1000,
      height: 500,
      ppi: 300,
      quality: 80,
      background: "transparent",
    });

    expect(request.params.formats[0]).toMatchObject({
      format: "webp",
      width: 1000,
      quality: 80,
      lossless: false,
    });
  });
});

async function createSourceAsset(): Promise<{ id: string; originalPath: string; bytes: Buffer }> {
  const bytes = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#243b53" },
  }).png().toBuffer();
  const id = crypto.randomUUID();
  const stored = await storeOriginalAndDerivatives(id, "source.png", "image/png", bytes);
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT INTO assets (
      id, user_id, original_filename, sanitized_filename, extension, detected_mime,
      asset_kind, file_size_bytes, width, height, megapixels, aspect_ratio, color_space,
      has_alpha, sha256, dhash, original_path, preview_path, thumbnail_path, status,
      created_at, updated_at
    ) VALUES (?, 'local-contributor', 'source.png', 'source.png', '.png', 'image/png',
      'raster', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'uploaded', ?, ?)`
  ).run(
    id,
    bytes.length,
    stored.width,
    stored.height,
    stored.megapixels,
    stored.aspectRatio,
    stored.colorSpace,
    computeSha256(bytes),
    stored.dhash,
    stored.originalPath,
    stored.previewPath,
    stored.thumbnailPath,
    now,
    now
  );
  return { id, originalPath: stored.originalPath, bytes };
}

describe("VectorCraft persistence adapter", () => {
  it("creates an immutable edited asset revision and avoids duplicate records", async () => {
    const source = await createSourceAsset();
    const editedBytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#c026d3" },
    }).png().toBuffer();

    const first = await saveVectorCraftArtwork(source.id, "source-edited.png", editedBytes);
    const duplicate = await saveVectorCraftArtwork(source.id, "source-edited.png", editedBytes);
    const unchanged = await saveVectorCraftArtwork(source.id, "source.png", source.bytes);

    expect(first.revisionNumber).toBe(1);
    expect(first.asset.id).not.toBe(source.id);
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.asset.id).toBe(first.asset.id);
    expect(unchanged.unchanged).toBe(true);
    expect(listVectorCraftAssetEdits(source.id)).toHaveLength(1);
    expect(Number((getDb().prepare("SELECT COUNT(*) AS count FROM assets").get() as { count: number }).count)).toBe(2);
    expect(fs.readFileSync(source.originalPath)).toEqual(source.bytes);
  });

  it("rejects unsafe SVG exports before storing a revision", async () => {
    const source = await createSourceAsset();
    const unsafe = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`
    );

    await expect(saveVectorCraftArtwork(source.id, "unsafe.svg", unsafe)).rejects.toThrow(
      /script.*rejected for security/i
    );
    expect(listVectorCraftAssetEdits(source.id)).toHaveLength(0);
    expect(Number((getDb().prepare("SELECT COUNT(*) AS count FROM assets").get() as { count: number }).count)).toBe(1);
  });

  it("stores project revisions privately, reopens saved bytes, and deduplicates identical saves", async () => {
    const source = await createSourceAsset();
    const examplesDir = path.join(process.cwd(), "integrations", "vectorcraft", "examples");
    const firstBytes = fs.readFileSync(path.join(examplesDir, "dusk-poster.vectorcraft"));
    const secondBytes = fs.readFileSync(path.join(examplesDir, "ribbons.vectorcraft"));

    const first = saveVectorCraftProject(
      source.id,
      "source.vectorcraft",
      "Source project",
      firstBytes
    );
    const duplicate = saveVectorCraftProject(
      source.id,
      "source.vectorcraft",
      "Source project",
      firstBytes,
      first.project.id
    );
    const second = saveVectorCraftProject(
      source.id,
      "source.vectorcraft",
      "Source project",
      secondBytes,
      first.project.id
    );
    const stored = getVectorCraftProjectRevision(
      source.id,
      first.project.id,
      first.revision.id
    );

    expect(first.revision.revisionNumber).toBe(1);
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.revision.id).toBe(first.revision.id);
    expect(second.revision.revisionNumber).toBe(2);
    expect(stored).not.toBeNull();
    expect(fs.readFileSync(stored!.storagePath)).toEqual(firstBytes);
    expect(listVectorCraftProjects(source.id)).toHaveLength(1);
    expect(listVectorCraftProjects(source.id)[0].latestRevision?.revisionNumber).toBe(2);
  });
});

describe("VectorCraft Batch Studio helpers & action persistence", () => {
  it("replays recorded transforms against the current selection, not the original document object IDs", () => {
    const raw = JSON.stringify({
      name: "Resize",
      actions: [
        {
          name: "Resize",
          steps: [
            {
              command: "object.transform",
              params: { ids: [17], matrix: [2, 0, 0, 2, 5, 6] },
            },
            {
              command: "command.batch",
              params: {
                commands: [
                  {
                    command: "object.transform",
                    params: { ids: [18], matrix: [0.5, 0, 0, 0.5, 0, 0] },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(JSON.parse(prepareVectorCraftActionSetForPlayback(raw))).toEqual({
      name: "Resize",
      actions: [
        {
          name: "Resize",
          steps: [
            { command: "object.transform", params: { matrix: [2, 0, 0, 2, 5, 6] } },
            {
              command: "command.batch",
              params: {
                commands: [
                  { command: "object.transform", params: { matrix: [0.5, 0, 0, 0.5, 0, 0] } },
                ],
              },
            },
          ],
        },
      ],
    });
  });

  it("converts artboard units to points and validates VectorCraft max size", () => {
    expect(toPoints(2, "Inches")).toBe(144);
    expect(toPoints(25.4, "Millimeters")).toBeCloseTo(72, 4);
    expect(validateArtboardConfig({ width: 2000, height: 1500, unit: "Pixels", placement: "fit" })).toEqual({
      widthPt: 2000,
      heightPt: 1500,
    });
    expect(() =>
      validateArtboardConfig({ width: 5_000_000, height: 1000, unit: "Points", placement: "fit" })
    ).toThrow(/maximum/i);
  });

  it("computes center, fit, and fill placement bounds accurately", () => {
    expect(
      computePlacementBounds({
        artboardWidthPt: 1000,
        artboardHeightPt: 1000,
        itemWidthPt: 400,
        itemHeightPt: 200,
        mode: "center",
      })
    ).toEqual({ shouldResize: false, targetWidthPt: 400, targetHeightPt: 200 });

    expect(
      computePlacementBounds({
        artboardWidthPt: 1000,
        artboardHeightPt: 1000,
        itemWidthPt: 400,
        itemHeightPt: 200,
        mode: "fit",
      })
    ).toEqual({ shouldResize: true, targetWidthPt: 1000, targetHeightPt: 500 });

    expect(
      computePlacementBounds({
        artboardWidthPt: 1000,
        artboardHeightPt: 1000,
        itemWidthPt: 400,
        itemHeightPt: 200,
        mode: "fill",
      })
    ).toEqual({ shouldResize: true, targetWidthPt: 2000, targetHeightPt: 1000 });
  });

  it("parses .vcactions JSON safely and persists reusable action sets in SQLite", () => {
    const raw = JSON.stringify({
      name: "Stock Vector Prep",
      actions: [
        { name: "Trace & Expand", steps: [{ command: "imageTrace.makeAndExpand" }] },
        { name: "Clean Paths", steps: [{ command: "object.path.cleanUp" }, { command: "object.expand" }] },
      ],
    });
    const parsed = parseVcActionsText(raw);
    expect(parsed.setName).toBe("Stock Vector Prep");
    expect(parsed.actions).toEqual([
      { name: "Trace & Expand", stepCount: 1 },
      { name: "Clean Paths", stepCount: 2 },
    ]);

    const saved = saveVectorCraftActionSet({
      name: parsed.setName,
      source: "editor_sync",
      actions: parsed.actions,
      rawVcactions: raw,
    });
    expect(listVectorCraftActionSets()).toHaveLength(1);
    expect(listVectorCraftActionSets()[0].actions).toHaveLength(2);

    expect(deleteVectorCraftActionSet(saved.id)).toBe(true);
    expect(listVectorCraftActionSets()).toHaveLength(0);
  });

  it("deletes a saved action from both the action list and its persisted .vcactions content", () => {
    const raw = JSON.stringify({
      name: "My Actions",
      actions: [
        { name: "Resize", steps: [{ command: "object.transform", params: { matrix: [2, 0, 0, 2, 0, 0] } }] },
        { name: "Trace", steps: [{ command: "imageTrace.make", params: { preset: "6 Colors" } }] },
      ],
    });
    const saved = saveVectorCraftActionSet({
      name: "My Actions",
      source: "editor_sync",
      actions: [
        { name: "Resize", stepCount: 1 },
        { name: "Trace", stepCount: 1 },
      ],
      rawVcactions: raw,
    });

    const updated = deleteVectorCraftAction(saved.id, "Resize");
    expect(updated?.actions).toEqual([{ name: "Trace", stepCount: 1 }]);
    expect(JSON.parse(updated!.rawVcactions).actions.map((action: { name: string }) => action.name)).toEqual([
      "Trace",
    ]);
    expect(listVectorCraftActionSets()[0].actions).toEqual([{ name: "Trace", stepCount: 1 }]);

    expect(deleteVectorCraftAction(saved.id, "Trace")).toBeNull();
    expect(listVectorCraftActionSets()).toHaveLength(0);
  });

  it("builds unique non-destructive output filenames", () => {
    expect(
      buildBatchOutputFilename({
        originalFilename: "flower photo.png",
        actionLabel: "Trace 6 Colors",
        format: "eps",
        index: 0,
      })
    ).toBe("flower_photo.eps");

    expect(
      buildBatchOutputFilename({
        originalFilename: "flower photo.png",
        actionLabel: "Trace 6 Colors",
        format: "svg",
        index: 0,
        preserveBaseName: false,
      })
    ).toBe("flower_photo-trace-6-colors.svg");
  });
});
