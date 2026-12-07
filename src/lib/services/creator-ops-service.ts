import { getDb, logAuditEvent } from "../db";
import type { EarningsRecord, RejectionRecord } from "../types";

export function normalizeRejectionReason(raw: string): {
  category: string;
  checklist: string[];
} {
  const lower = raw.toLowerCase();
  if (/focus|blur|soft|sharp/.test(lower)) {
    return {
      category: "Focus / Sharpness",
      checklist: [
        "Inspect subject at 100% zoom in AI Inspector.",
        "Avoid heavy AI upscaling or motion blur on primary focal point.",
      ],
    };
  }
  if (/trademark|logo|brand|ip|copyright|property|release/.test(lower)) {
    return {
      category: "IP / Trademark / Release",
      checklist: [
        "Remove recognizable brand logos, product names, or copyrighted artwork.",
        "Attach signed model/property release or submit as Editorial if permitted.",
      ],
    };
  }
  if (/noise|grain|artifact|compression|banding|pixel/.test(lower)) {
    return {
      category: "Technical Artifacts / Noise",
      checklist: [
        "Export at high JPEG quality (90%+) from uncompressed master.",
        "Inspect shadow areas at 100% zoom for banding or JPEG blocking.",
      ],
    };
  }
  if (/title|keyword|spam|metadata|description|irrelevant/.test(lower)) {
    return {
      category: "Metadata / Keyword Quality",
      checklist: [
        "Remove irrelevant trending terms, brand names, and duplicate keywords.",
        "Keep title concise and strictly grounded in visible subjects.",
      ],
    };
  }
  if (/similar|duplicate|spam|series/.test(lower)) {
    return {
      category: "Similarity / Redundant Series",
      checklist: [
        "Run Duplicate Radar before submission.",
        "Differentiate angle, lighting, or composition significantly between series uploads.",
      ],
    };
  }
  return {
    category: "Editorial / Aesthetic / Other",
    checklist: [
      "Review marketplace guidelines for the specific rejection note.",
      "Verify lighting, composition, and commercial utility.",
    ],
  };
}

export function listRejections(): {
  items: RejectionRecord[];
  patterns: Array<{ category: string; count: number }>;
} {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM rejection_records ORDER BY rejected_at DESC, created_at DESC`)
    .all() as Record<string, unknown>[];

  const items: RejectionRecord[] = rows.map((r) => ({
    id: String(r.id),
    assetId: r.asset_id === null ? null : String(r.asset_id),
    marketplace: String(r.marketplace),
    rawReason: String(r.raw_reason),
    normalizedCategory: String(r.normalized_category),
    notes: String(r.notes || ""),
    rejectedAt: String(r.rejected_at),
    createdAt: String(r.created_at),
  }));

  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.normalizedCategory, (counts.get(item.normalizedCategory) || 0) + 1);
  }
  const patterns = Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  return { items, patterns };
}

export function createRejectionRecord(params: {
  assetId?: string | null;
  marketplace: string;
  rawReason: string;
  notes?: string;
  rejectedAt?: string;
}): RejectionRecord & { checklist: string[] } {
  const db = getDb();
  const norm = normalizeRejectionReason(params.rawReason);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const rejectedAt = params.rejectedAt || now.slice(0, 10);

  db.prepare(
    `INSERT INTO rejection_records (id, asset_id, marketplace, raw_reason, normalized_category, notes, rejected_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.assetId ?? null,
    params.marketplace,
    params.rawReason.trim(),
    norm.category,
    params.notes || "",
    rejectedAt,
    now
  );

  return {
    id,
    assetId: params.assetId ?? null,
    marketplace: params.marketplace,
    rawReason: params.rawReason.trim(),
    normalizedCategory: norm.category,
    notes: params.notes || "",
    rejectedAt,
    createdAt: now,
    checklist: norm.checklist,
  };
}

export function listEarnings(): {
  items: EarningsRecord[];
  totalsByCurrency: Array<{ currency: string; totalAmount: number; totalDownloads: number }>;
  byMarketplace: Array<{ marketplace: string; totalAmount: number; totalDownloads: number }>;
} {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM earnings_records ORDER BY period_date DESC, created_at DESC`)
    .all() as Record<string, unknown>[];

  const items: EarningsRecord[] = rows.map((r) => ({
    id: String(r.id),
    marketplace: String(r.marketplace),
    amount: Number(r.amount),
    currency: String(r.currency),
    downloads: Number(r.downloads),
    periodDate: String(r.period_date),
    source: r.source as EarningsRecord["source"],
    notes: String(r.notes || ""),
    createdAt: String(r.created_at),
  }));

  const currMap = new Map<string, { totalAmount: number; totalDownloads: number }>();
  const mpMap = new Map<string, { totalAmount: number; totalDownloads: number }>();

  for (const i of items) {
    const c = currMap.get(i.currency) || { totalAmount: 0, totalDownloads: 0 };
    c.totalAmount += i.amount;
    c.totalDownloads += i.downloads;
    currMap.set(i.currency, c);

    const m = mpMap.get(i.marketplace) || { totalAmount: 0, totalDownloads: 0 };
    m.totalAmount += i.amount;
    m.totalDownloads += i.downloads;
    mpMap.set(i.marketplace, m);
  }

  return {
    items,
    totalsByCurrency: Array.from(currMap.entries()).map(([currency, v]) => ({
      currency,
      totalAmount: Number(v.totalAmount.toFixed(2)),
      totalDownloads: v.totalDownloads,
    })),
    byMarketplace: Array.from(mpMap.entries()).map(([marketplace, v]) => ({
      marketplace,
      totalAmount: Number(v.totalAmount.toFixed(2)),
      totalDownloads: v.totalDownloads,
    })),
  };
}

export function addEarningsRecords(
  records: Array<{
    marketplace: string;
    amount: number;
    currency?: string;
    downloads?: number;
    periodDate: string;
    source: "manual" | "csv_import";
    notes?: string;
  }>
): number {
  const db = getDb();
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO earnings_records (id, marketplace, amount, currency, downloads, period_date, source, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let count = 0;
  for (const r of records) {
    if (!Number.isFinite(r.amount)) continue;
    insert.run(
      crypto.randomUUID(),
      r.marketplace,
      r.amount,
      r.currency || "USD",
      r.downloads ?? 0,
      r.periodDate,
      r.source,
      r.notes || "",
      now
    );
    count++;
  }
  logAuditEvent("earnings_recorded", "earnings", null, { count });
  return count;
}

export function getPortfolioAnalytics() {
  const db = getDb();

  const totalAssets = Number(
    (db.prepare(`SELECT COUNT(*) as c FROM assets`).get() as { c: number }).c
  );
  const byKind = db
    .prepare(`SELECT asset_kind as label, COUNT(*) as count FROM assets GROUP BY asset_kind`)
    .all() as Array<{ label: string; count: number }>;

  const byStatus = db
    .prepare(`SELECT status as label, COUNT(*) as count FROM assets GROUP BY status`)
    .all() as Array<{ label: string; count: number }>;

  const avgScores = db
    .prepare(
      `SELECT
         ROUND(AVG(technical_score), 1) as avgTechnical,
         ROUND(AVG(metadata_score), 1) as avgMetadata,
         ROUND(AVG(overall_readiness_score), 1) as avgOverall
       FROM analysis_reports`
    )
    .get() as {
    avgTechnical: number | null;
    avgMetadata: number | null;
    avgOverall: number | null;
  };

  const topFindings = db
    .prepare(
      `SELECT title, severity, COUNT(*) as count
       FROM analysis_findings
       WHERE severity IN ('critical', 'warning')
       GROUP BY title, severity
       ORDER BY count DESC
       LIMIT 8`
    )
    .all() as Array<{ title: string; severity: string; count: number }>;

  const marketplaceReadiness = db
    .prepare(
      `SELECT marketplace_name as marketplace, ROUND(AVG(readiness_score), 1) as avgReadiness, COUNT(*) as evaluated
       FROM marketplace_assessments
       GROUP BY marketplace_id, marketplace_name`
    )
    .all() as Array<{ marketplace: string; avgReadiness: number | null; evaluated: number }>;

  const metadataCoverage = Number(
    (db.prepare(`SELECT COUNT(DISTINCT asset_id) as c FROM metadata_sets`).get() as { c: number }).c
  );

  return {
    totalAssets,
    metadataCoverage,
    avgScores,
    byKind,
    byStatus,
    topFindings,
    marketplaceReadiness,
  };
}

export function ensureAndListCalendarEvents() {
  const db = getDb();
  const countRow = db.prepare(`SELECT COUNT(*) as c FROM calendar_events`).get() as { c: number };
  if (Number(countRow.c) === 0) {
    const year = new Date().getUTCFullYear();
    const seeds = [
      {
        title: "New Year & Q1 Fitness / Planning",
        event_date: `${year + 1}-01-01`,
        region: "Global",
        category: "Seasonal",
        lead_time_days: 60,
        asset_types: ["Photography", "Vector"],
        source: "Standard Annual Calendar",
      },
      {
        title: "Valentine's Day",
        event_date: `${year + 1}-02-14`,
        region: "Global",
        category: "Holiday",
        lead_time_days: 45,
        asset_types: ["Vector", "Illustration", "Photography"],
        source: "Standard Annual Calendar",
      },
      {
        title: "Earth Day / Sustainability",
        event_date: `${year + 1}-04-22`,
        region: "Global",
        category: "Awareness",
        lead_time_days: 45,
        asset_types: ["Photography", "SVG Icons"],
        source: "UN / Global Calendar",
      },
      {
        title: "Back to School / Education",
        event_date: `${year + 1}-08-15`,
        region: "North America / Europe",
        category: "Seasonal",
        lead_time_days: 60,
        asset_types: ["Photography", "Vector Banner"],
        source: "Standard Academic Calendar",
      },
      {
        title: "Black Friday & Holiday Retail",
        event_date: `${year + 1}-11-27`,
        region: "Global",
        category: "Commerce",
        lead_time_days: 60,
        asset_types: ["Vector", "3D / Mockup", "Banner"],
        source: "Retail Calendar",
      },
    ];
    const now = new Date().toISOString();
    const ins = db.prepare(
      `INSERT INTO calendar_events (id, title, event_date, region, category, lead_time_days, asset_types_json, source, notes, is_custom, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?)`
    );
    for (const s of seeds) {
      ins.run(
        crypto.randomUUID(),
        s.title,
        s.event_date,
        s.region,
        s.category,
        s.lead_time_days,
        JSON.stringify(s.asset_types),
        s.source,
        now
      );
    }
  }

  const rows = db
    .prepare(`SELECT * FROM calendar_events ORDER BY event_date ASC`)
    .all() as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    eventDate: String(r.event_date),
    region: String(r.region),
    category: String(r.category),
    leadTimeDays: Number(r.lead_time_days),
    assetTypes: JSON.parse(String(r.asset_types_json || "[]")) as string[],
    source: String(r.source),
    notes: String(r.notes || ""),
    isCustom: Boolean(r.is_custom),
  }));
}
