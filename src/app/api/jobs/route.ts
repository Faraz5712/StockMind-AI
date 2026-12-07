import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  enqueueBackgroundJob,
  processNextQueuedJob,
  recoverStaleJobs,
  triggerBackgroundWorkerDrain,
} from "@/lib/services/worker-service";

export async function GET() {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const recovered = recoverStaleJobs();
  const jobs = getDb()
    .prepare(`SELECT * FROM jobs ORDER BY created_at DESC LIMIT 50`)
    .all();

  return NextResponse.json({ recovered, jobs });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as {
    action?: "enqueue" | "process_next" | "recover";
    assetId?: string;
    jobType?: "analyze" | "metadata";
    payload?: Record<string, unknown>;
  };

  if (body.action === "recover") {
    const recovered = recoverStaleJobs();
    return NextResponse.json({ recovered });
  }

  if (body.action === "process_next") {
    const res = await processNextQueuedJob();
    return NextResponse.json(res);
  }

  if (!body.assetId || !body.jobType) {
    return NextResponse.json({ error: "assetId and jobType required." }, { status: 400 });
  }

  const job = enqueueBackgroundJob({
    assetId: body.assetId,
    jobType: body.jobType,
    payload: body.payload,
  });
  triggerBackgroundWorkerDrain();
  return NextResponse.json({ job }, { status: 202 });
}
