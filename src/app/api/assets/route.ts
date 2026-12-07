import { NextRequest, NextResponse } from "next/server";
import { getDb, logAuditEvent } from "@/lib/db";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { validateUploadedFile } from "@/lib/file-validation";
import {
  createJobRecord,
  listAssets,
  runFullAssetAnalysis,
  updateJobRecord,
} from "@/lib/services/asset-service";
import { computeSha256, storeOriginalAndDerivatives } from "@/lib/storage";
import { extractSafeZipEntries, isZipBuffer } from "@/lib/zip-utils";
import { enqueueBackgroundJob, triggerBackgroundWorkerDrain } from "@/lib/services/worker-service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const sp = req.nextUrl.searchParams;
    const result = listAssets({
      q: sp.get("q") || undefined,
      kind: sp.get("kind") || undefined,
      status: sp.get("status") || undefined,
      limit: Number(sp.get("limit") || "50"),
      offset: Number(sp.get("offset") || "0"),
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list assets." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const formData = await req.formData();
    const files = formData.getAll("files").filter((v): v is File => v instanceof File);
    const singleFile = formData.get("file");
    if (singleFile instanceof File) {
      files.push(singleFile);
    }

    if (files.length === 0) {
      return NextResponse.json({ error: "No files provided." }, { status: 400 });
    }

    const autoAnalyze = formData.get("autoAnalyze") !== "false";
    const backgroundMode = formData.get("background") === "true";
    const batchId = files.length > 1 ? crypto.randomUUID() : null;
    const db = getDb();

    // Expand any ZIP archives securely before processing
    const expandedItems: Array<{ filename: string; buffer: Buffer }> = [];
    const results: Array<{
      filename: string;
      ok: boolean;
      assetId?: string;
      status?: string;
      warnings?: string[];
      error?: string;
    }> = [];

    for (const file of files) {
      const buf = Buffer.from(await file.arrayBuffer());
      if (file.name.toLowerCase().endsWith(".zip") || isZipBuffer(buf)) {
        const extracted = await extractSafeZipEntries(buf);
        if (!extracted.ok) {
          results.push({
            filename: file.name,
            ok: false,
            error: extracted.error || "ZIP extraction failed.",
          });
          continue;
        }
        for (const entry of extracted.entries) {
          if (!entry.ok || !entry.buffer) {
            results.push({
              filename: `${file.name}/${entry.entryName}`,
              ok: false,
              error: entry.error || "Invalid ZIP entry.",
            });
          } else {
            expandedItems.push({ filename: entry.entryName, buffer: entry.buffer });
          }
        }
      } else {
        expandedItems.push({ filename: file.name, buffer: buf });
      }
    }

    // Per-file isolation: one failed file never aborts the rest of the batch
    for (const item of expandedItems) {
      const job = createJobRecord({
        assetId: null,
        batchId,
        jobType: "upload",
        stage: "validating",
        message: `Validating ${item.filename}`,
      });

      try {
        const buffer = item.buffer;
        const validation = validateUploadedFile(item.filename, buffer);

        if (!validation.valid) {
          updateJobRecord(job.id, {
            status: "failed",
            stage: "validation_failed",
            errorSafe: validation.error || "Invalid file.",
            message: `Rejected ${item.filename}`,
          });
          results.push({
            filename: item.filename,
            ok: false,
            error: validation.error || "File validation failed.",
          });
          continue;
        }

        const assetId = crypto.randomUUID();
        const sha256 = computeSha256(buffer);
        const stored = await storeOriginalAndDerivatives(
          assetId,
          validation.sanitizedFilename,
          validation.detectedMime,
          buffer
        );

        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO assets (
            id, user_id, original_filename, sanitized_filename, extension,
            detected_mime, asset_kind, file_size_bytes, width, height, megapixels,
            aspect_ratio, color_space, has_alpha, sha256, dhash, original_path,
            preview_path, thumbnail_path, status, created_at, updated_at
          ) VALUES (?, 'local-contributor', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploaded', ?, ?)`
        ).run(
          assetId,
          item.filename,
          validation.sanitizedFilename,
          validation.extension,
          validation.detectedMime,
          validation.assetKind,
          buffer.length,
          stored.width,
          stored.height,
          stored.megapixels,
          stored.aspectRatio,
          stored.colorSpace,
          stored.hasAlpha === null ? null : stored.hasAlpha ? 1 : 0,
          sha256,
          stored.dhash,
          stored.originalPath,
          stored.previewPath,
          stored.thumbnailPath,
          now,
          now
        );

        db.prepare(`UPDATE jobs SET asset_id = ? WHERE id = ?`).run(assetId, job.id);
        updateJobRecord(job.id, {
          status: "completed",
          stage: "stored",
          percent: 100,
          message: `Stored ${item.filename} securely`,
        });

        logAuditEvent("asset_uploaded", "asset", assetId, {
          filename: validation.sanitizedFilename,
          mime: validation.detectedMime,
          bytes: buffer.length,
        });

        let finalStatus = "uploaded";
        if (autoAnalyze) {
          if (backgroundMode) {
            enqueueBackgroundJob({ assetId, batchId, jobType: "analyze" });
            triggerBackgroundWorkerDrain();
            finalStatus = "queued";
          } else {
            try {
              const analysis = await runFullAssetAnalysis(assetId);
              finalStatus =
                analysis.report.riskLabel === "High observed risk" ? "needs_fix" : "analyzed";
            } catch {
              finalStatus = "failed";
            }
          }
        }

        results.push({
          filename: item.filename,
          ok: true,
          assetId,
          status: finalStatus,
          warnings: validation.warnings,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Upload failed.";
        updateJobRecord(job.id, {
          status: "failed",
          stage: "error",
          errorSafe: msg,
          message: `Failed ${item.filename}`,
        });
        results.push({ filename: item.filename, ok: false, error: msg });
      }
    }

    const anySuccess = results.some((r) => r.ok);
    return NextResponse.json(
      { batchId, results },
      { status: anySuccess ? 201 : 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload request failed." },
      { status: 500 }
    );
  }
}
