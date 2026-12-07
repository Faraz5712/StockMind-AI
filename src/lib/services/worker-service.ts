import { getDb } from "../db";
import {
  generateAndSaveMetadata,
  runFullAssetAnalysis,
  updateJobRecord,
} from "./asset-service";
import type { JobRecord } from "../types";

export interface EnqueueJobParams {
  assetId: string | null;
  batchId?: string | null;
  jobType: "analyze" | "metadata";
  payload?: Record<string, unknown>;
}

export function enqueueBackgroundJob(params: EnqueueJobParams): JobRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const message =
    params.jobType === "analyze"
      ? "Queued for background technical & AI inspection"
      : "Queued for background metadata generation";

  db.prepare(
    `INSERT INTO jobs (id, asset_id, batch_id, job_type, status, stage, percent, message, provider, model_id, retry_count, error_safe, payload_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'queued', 'queued', 0, ?, NULL, NULL, 0, NULL, ?, ?, ?)`
  ).run(
    id,
    params.assetId,
    params.batchId ?? null,
    params.jobType,
    message,
    JSON.stringify(params.payload || {}),
    now,
    now
  );

  return getJobById(id)!;
}

export function getJobById(id: string): JobRecord | null {
  const db = getDb();
  const r = db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    assetId: r.asset_id === null ? null : String(r.asset_id),
    batchId: r.batch_id === null ? null : String(r.batch_id),
    jobType: r.job_type as JobRecord["jobType"],
    status: r.status as JobRecord["status"],
    stage: String(r.stage),
    percent: r.percent === null ? null : Number(r.percent),
    message: String(r.message),
    provider: r.provider === null ? null : String(r.provider),
    modelId: r.model_id === null ? null : String(r.model_id),
    retryCount: Number(r.retry_count),
    errorSafe: r.error_safe === null ? null : String(r.error_safe),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

/**
 * Recovers jobs that were left in `processing` or `validating` state after a server restart.
 */
export function recoverStaleJobs(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE jobs
       SET status = 'queued', stage = 'recovered_after_restart',
           message = 'Re-queued automatically after server restart', updated_at = ?
       WHERE status IN ('processing', 'validating') AND job_type IN ('analyze', 'metadata')`
    )
    .run(now);
  return Number(res.changes || 0);
}

export async function processNextQueuedJob(maxRetries = 2): Promise<{
  processed: boolean;
  jobId?: string;
  status?: string;
}> {
  const db = getDb();
  const candidate = db
    .prepare(
      `SELECT id, asset_id, job_type, retry_count, payload_json
       FROM jobs
       WHERE status = 'queued' AND job_type IN ('analyze', 'metadata')
       ORDER BY created_at ASC
       LIMIT 1`
    )
    .get() as
    | {
        id: string;
        asset_id: string | null;
        job_type: "analyze" | "metadata";
        retry_count: number;
        payload_json: string | null;
      }
    | undefined;

  if (!candidate) {
    return { processed: false };
  }

  const now = new Date().toISOString();
  const claimed = db
    .prepare(
      `UPDATE jobs SET status = 'processing', stage = 'worker_claimed', percent = 15, updated_at = ?
       WHERE id = ? AND status = 'queued'`
    )
    .run(now, candidate.id);

  if (Number(claimed.changes || 0) === 0) {
    return { processed: false };
  }

  try {
    if (!candidate.asset_id) {
      throw new Error("Missing asset_id for worker job.");
    }

    if (candidate.job_type === "analyze") {
      updateJobRecord(candidate.id, {
        stage: "analyzing",
        percent: 50,
        message: "Worker running inspection & marketplace readiness",
      });
      await runFullAssetAnalysis(candidate.asset_id);
      updateJobRecord(candidate.id, {
        status: "completed",
        stage: "done",
        percent: 100,
        message: "Background analysis completed",
      });
    } else if (candidate.job_type === "metadata") {
      const payload = JSON.parse(candidate.payload_json || "{}") as {
        marketplaceId?: string;
        language?: string;
      };
      updateJobRecord(candidate.id, {
        stage: "generating_metadata",
        percent: 50,
        message: "Worker generating marketplace metadata",
      });
      await generateAndSaveMetadata({
        assetId: candidate.asset_id,
        marketplaceId: payload.marketplaceId || "adobe_stock",
        language: payload.language || "en",
      });
      updateJobRecord(candidate.id, {
        status: "completed",
        stage: "done",
        percent: 100,
        message: "Background metadata generation completed",
      });
    }

    return { processed: true, jobId: candidate.id, status: "completed" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Worker job failed.";
    const nextRetry = candidate.retry_count + 1;
    if (nextRetry <= maxRetries) {
      updateJobRecord(candidate.id, {
        status: "queued",
        stage: "retry_scheduled",
        retryCount: nextRetry,
        errorSafe: msg,
        message: `Retrying (${nextRetry}/${maxRetries}) after error`,
      });
      return { processed: true, jobId: candidate.id, status: "queued" };
    }

    updateJobRecord(candidate.id, {
      status: "failed",
      stage: "failed",
      retryCount: nextRetry,
      errorSafe: msg,
      message: "Worker job failed after max retries",
    });
    return { processed: true, jobId: candidate.id, status: "failed" };
  }
}

let workerTimer: NodeJS.Timeout | null = null;
let draining = false;

export function triggerBackgroundWorkerDrain(): void {
  if (workerTimer || draining) return;
  workerTimer = setTimeout(async () => {
    workerTimer = null;
    if (draining) return;
    draining = true;
    try {
      recoverStaleJobs();
      for (let i = 0; i < 20; i++) {
        const res = await processNextQueuedJob();
        if (!res.processed) break;
      }
    } finally {
      draining = false;
    }
  }, 50);
}
