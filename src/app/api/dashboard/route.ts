import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getGroqConfig } from "@/lib/ai/groq-provider";

export async function GET() {
  try {
    const db = getDb();

    const totalAssets = Number(
      (db.prepare(`SELECT COUNT(*) as c FROM assets`).get() as { c: number }).c
    );
    const analyzedAssets = Number(
      (db.prepare(`SELECT COUNT(*) as c FROM assets WHERE status = 'analyzed'`).get() as { c: number }).c
    );
    const needsAttention = Number(
      (
        db
          .prepare(`SELECT COUNT(*) as c FROM assets WHERE status IN ('needs_fix', 'failed')`)
          .get() as { c: number }
      ).c
    );
    const queuedJobs = Number(
      (
        db
          .prepare(`SELECT COUNT(*) as c FROM jobs WHERE status IN ('queued', 'validating', 'processing')`)
          .get() as { c: number }
      ).c
    );

    const recentAssets = db
      .prepare(
        `SELECT id, original_filename, asset_kind, detected_mime, width, height, megapixels, status, created_at
         FROM assets ORDER BY created_at DESC LIMIT 6`
      )
      .all() as Record<string, unknown>[];

    const recentJobs = db
      .prepare(
        `SELECT id, asset_id, job_type, status, stage, message, provider, model_id, error_safe, created_at, updated_at
         FROM jobs ORDER BY created_at DESC LIMIT 12`
      )
      .all() as Record<string, unknown>[];

    const readinessSummary = db
      .prepare(
        `SELECT marketplace_id, marketplace_name, status, COUNT(*) as count
         FROM marketplace_assessments
         GROUP BY marketplace_id, marketplace_name, status`
      )
      .all() as Record<string, unknown>[];

    const metadataCompletedAssets = Number(
      (
        db
          .prepare(`SELECT COUNT(DISTINCT asset_id) as c FROM metadata_sets`)
          .get() as { c: number }
      ).c
    );

    const avgReadinessRow = db
      .prepare(`SELECT ROUND(AVG(readiness_score), 1) as avg FROM marketplace_assessments`)
      .get() as { avg: number | null };

    const activitySeries = db
      .prepare(
        `SELECT substr(created_at, 1, 10) as day,
                COUNT(*) as uploaded,
                SUM(CASE WHEN status = 'analyzed' THEN 1 ELSE 0 END) as analyzed
         FROM assets
         GROUP BY day
         ORDER BY day ASC
         LIMIT 30`
      )
      .all() as Array<{ day: string; uploaded: number; analyzed: number }>;

    const topInsights = db
      .prepare(
        `SELECT f.title, f.severity, f.recommendation, a.id as asset_id, a.original_filename
         FROM analysis_findings f
         JOIN analysis_reports r ON r.id = f.report_id
         JOIN assets a ON a.id = r.asset_id
         WHERE f.severity IN ('critical', 'warning')
         ORDER BY r.created_at DESC
         LIMIT 5`
      )
      .all() as Array<{
      title: string;
      severity: string;
      recommendation: string | null;
      asset_id: string;
      original_filename: string;
    }>;

    const calendarEvents = db
      .prepare(
        `SELECT id, title, event_date, region, category FROM calendar_events ORDER BY event_date ASC LIMIT 12`
      )
      .all() as Array<{
      id: string;
      title: string;
      event_date: string;
      region: string;
      category: string;
    }>;

    const trendSources = db
      .prepare(`SELECT id, name, freshness_state, last_collected_at FROM trend_sources`)
      .all() as Array<{
      id: string;
      name: string;
      freshness_state: string;
      last_collected_at: string | null;
    }>;

    return NextResponse.json({
      kpis: {
        totalAssets,
        analyzedAssets,
        needsAttention,
        queuedJobs,
        metadataCompletedAssets,
        avgReadiness: avgReadinessRow.avg,
      },
      recentAssets,
      recentJobs,
      readinessSummary,
      activitySeries,
      topInsights,
      calendarEvents,
      trendSources,
      groq: getGroqConfig(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load dashboard." },
      { status: 500 }
    );
  }
}
