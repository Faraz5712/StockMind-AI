import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { diagnoseRuntimeIssueWithGroq, getGroqConfig } from "@/lib/ai/groq-provider";
import { getDb, logAuditEvent } from "@/lib/db";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { recoverStaleJobs } from "@/lib/services/worker-service";
import { ensureStorageDirs } from "@/lib/storage";

const AutoHealSchema = z.object({
  action: z.literal("auto_heal"),
  reason: z.string().trim().max(500).optional(),
});

const RuntimeIssueSchema = z.object({
  message: z.string().trim().min(1).max(1200),
  section: z.string().trim().min(1).max(80),
});

function sanitizeDiagnostic(value: string): string {
  return value
    .replace(/\b(?:gsk_[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,})\b/gi, "[REDACTED_SECRET]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED_SECRET]")
    .replace(/https?:\/\/[^\s)"']+/gi, "[URL]")
    .replace(/(?:[A-Za-z]:\\|\/(?:Users|home)\/)[^\s)"']+/gi, "[LOCAL_PATH]")
    .slice(0, 1200);
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const body: unknown = await req.json();

    const autoHeal = AutoHealSchema.safeParse(body);
    if (autoHeal.success) {
      const dbOk = Boolean(getDb().prepare("SELECT 1 AS ok").get());
      ensureStorageDirs();
      const staleJobsRecovered = recoverStaleJobs();
      const actionsApplied: string[] = [];
      if (staleJobsRecovered > 0) {
        actionsApplied.push(`Re-queued ${staleJobsRecovered} stalled background job(s)`);
      }
      actionsApplied.push("Verified storage directories and SQLite connection");
      if (staleJobsRecovered > 0 || autoHeal.data.reason) {
        logAuditEvent("runtime_auto_heal", "system", "self_repair", {
          staleJobsRecovered,
          reason: autoHeal.data.reason ? sanitizeDiagnostic(autoHeal.data.reason) : null,
        });
      }
      return NextResponse.json({
        ok: dbOk,
        staleJobsRecovered,
        storageVerified: true,
        actionsApplied,
      });
    }

    const parsed = RuntimeIssueSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Provide a short runtime error and current section." }, { status: 400 });
    }
    if (!getGroqConfig().configured) {
      return NextResponse.json(
        { error: "Groq is not configured. Add a Groq API key in API & Integrations." },
        { status: 503 }
      );
    }

    const diagnosis = await diagnoseRuntimeIssueWithGroq({
      message: sanitizeDiagnostic(parsed.data.message),
      section: sanitizeDiagnostic(parsed.data.section),
    });
    return NextResponse.json(diagnosis);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Runtime diagnosis failed." },
      { status: 502 }
    );
  }
}
