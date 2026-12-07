import { getDb } from "../db";
import { resolveNextGroqCredential } from "../security/credentials";
import type { DataClass } from "../types";

export interface TrendSourceRecord {
  id: string;
  name: string;
  sourceType: string;
  sourceUrl: string;
  lastCollectedAt: string | null;
  freshnessState: string;
  lastError: string | null;
  enabled: boolean;
}

export interface TrendObservationRecord {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  topic: string;
  region: string;
  category: string;
  metricName: string;
  metricValue: number | null;
  metricUnit: string | null;
  dataClass: DataClass;
  methodology: string;
  publishedAt: string | null;
  observedAt: string;
  collectedAt: string;
}

export interface KeywordSuggestion {
  term: string;
  type: "seed" | "observed_trend" | "long_tail" | "commercial_intent";
  trendSignal: string;
  competitionEstimate: "Low" | "Medium" | "High" | "Unknown";
  dataClass: DataClass;
  sourceNote: string;
}

export interface OpportunityRecord {
  id: string;
  concept: string;
  rationale: string;
  sources: string[];
  demandSignal: string;
  competitionEstimate: "Low" | "Medium" | "High";
  recommendedAssetTypes: string[];
  targetMarketplaces: string[];
  suggestedKeywords: string[];
  opportunityScore: number;
  confidence: number;
  freshness: string;
  dataClass: DataClass;
}

export function ensureTrendSources(): TrendSourceRecord[] {
  const db = getDb();
  const defaults = [
    {
      id: "wikimedia_pageviews",
      name: "Wikimedia Top Pageviews (Public REST API)",
      sourceType: "official_rest_api",
      sourceUrl: "https://wikimedia.org/api/rest_v1/",
    },
    {
      id: "google_trends_rss",
      name: "Google Trends Daily RSS (Public Feed)",
      sourceType: "public_rss",
      sourceUrl: "https://trends.google.com/trending/rss?geo=US",
    },
    {
      id: "manual_csv",
      name: "Contributor CSV / Manual Trend Import",
      sourceType: "user_import",
      sourceUrl: "local://csv-import",
    },
  ];

  const insert = db.prepare(
    `INSERT OR IGNORE INTO trend_sources (id, name, source_type, source_url, freshness_state, enabled)
     VALUES (?, ?, ?, ?, 'stale', 1)`
  );
  for (const d of defaults) {
    insert.run(d.id, d.name, d.sourceType, d.sourceUrl);
  }

  const rows = db.prepare(`SELECT * FROM trend_sources ORDER BY id ASC`).all() as Record<
    string,
    unknown
  >[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    sourceType: String(r.source_type),
    sourceUrl: String(r.source_url),
    lastCollectedAt: r.last_collected_at === null ? null : String(r.last_collected_at),
    freshnessState: String(r.freshness_state),
    lastError: r.last_error === null ? null : String(r.last_error),
    enabled: Boolean(r.enabled),
  }));
}

export function listTrendObservations(filters?: {
  region?: string;
  category?: string;
  q?: string;
  limit?: number;
}): TrendObservationRecord[] {
  ensureTrendSources();
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (filters?.region && filters.region !== "all") {
    where.push(`region = ?`);
    params.push(filters.region);
  }
  if (filters?.category && filters.category !== "all") {
    where.push(`category = ?`);
    params.push(filters.category);
  }
  if (filters?.q && filters.q.trim()) {
    where.push(`topic LIKE ?`);
    params.push(`%${filters.q.trim()}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filters?.limit ?? 60, 1), 200);
  const rows = db
    .prepare(
      `SELECT * FROM trend_observations ${whereSql} ORDER BY collected_at DESC, metric_value DESC LIMIT ?`
    )
    .all(...params, limit) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    sourceId: String(r.source_id),
    sourceName: String(r.source_name),
    sourceUrl: String(r.source_url),
    topic: String(r.topic),
    region: String(r.region),
    category: String(r.category),
    metricName: String(r.metric_name),
    metricValue: r.metric_value === null ? null : Number(r.metric_value),
    metricUnit: r.metric_unit === null ? null : String(r.metric_unit),
    dataClass: r.data_class as DataClass,
    methodology: String(r.methodology),
    publishedAt: r.published_at === null ? null : String(r.published_at),
    observedAt: String(r.observed_at),
    collectedAt: String(r.collected_at),
  }));
}

function getYesterdayYMDParts(): { y: string; m: string; d: string; iso: string } {
  const dt = new Date(Date.now() - 48 * 3600 * 1000); // 2 days ago guarantees Wikimedia finalization
  const y = String(dt.getUTCFullYear());
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return { y, m, d, iso: `${y}-${m}-${d}` };
}

export async function refreshLiveTrendSources(): Promise<{
  sources: TrendSourceRecord[];
  insertedCount: number;
  errors: string[];
}> {
  ensureTrendSources();
  const db = getDb();
  const now = new Date().toISOString();
  const errors: string[] = [];
  let insertedCount = 0;

  const insertObs = db.prepare(
    `INSERT INTO trend_observations (
      id, source_id, source_name, source_url, topic, region, category,
      metric_name, metric_value, metric_unit, data_class, methodology,
      published_at, observed_at, collected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Observed', ?, ?, ?, ?)`
  );

  // 1. Wikimedia Top Pageviews API (official public REST API)
  try {
    const { y, m, d, iso } = getYesterdayYMDParts();
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${y}/${m}/${d}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "StockMindAI/1.0 (https://localhost)" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Wikimedia API HTTP ${res.status}`);
    const json = (await res.json()) as {
      items?: Array<{ articles?: Array<{ article: string; views: number; rank: number }> }>;
    };
    const articles = (json.items?.[0]?.articles || [])
      .filter(
        (a) =>
          !a.article.startsWith("Special:") &&
          !a.article.startsWith("Main_Page") &&
          !a.article.startsWith("Wikipedia:")
      )
      .slice(0, 15);

    db.prepare(`DELETE FROM trend_observations WHERE source_id = 'wikimedia_pageviews'`).run();
    for (const a of articles) {
      const cleanTopic = a.article.replace(/_/g, " ");
      insertObs.run(
        crypto.randomUUID(),
        "wikimedia_pageviews",
        "Wikimedia Top Pageviews",
        url,
        cleanTopic,
        "Global",
        "Public Interest",
        "Daily Wikipedia Views",
        a.views,
        "views/day",
        "Official Wikimedia REST API top articles endpoint",
        iso,
        iso,
        now
      );
      insertedCount++;
    }
    db.prepare(
      `UPDATE trend_sources SET last_collected_at = ?, freshness_state = 'fresh', last_error = NULL WHERE id = 'wikimedia_pageviews'`
    ).run(now);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Wikimedia fetch failed";
    errors.push(`Wikimedia: ${msg}`);
    db.prepare(
      `UPDATE trend_sources SET freshness_state = 'error', last_error = ? WHERE id = 'wikimedia_pageviews'`
    ).run(msg);
  }

  // 2. Google Trends Daily RSS (public RSS)
  try {
    const rssUrl = "https://trends.google.com/trending/rss?geo=US";
    const res = await fetch(rssUrl, {
      headers: { "User-Agent": "StockMindAI/1.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Google Trends RSS HTTP ${res.status}`);
    const xml = await res.text();
    const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 15);

    if (itemMatches.length > 0) {
      db.prepare(`DELETE FROM trend_observations WHERE source_id = 'google_trends_rss'`).run();
    }
    for (const m of itemMatches) {
      const block = m[1];
      const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/);
      const trafficMatch = block.match(/<ht:approx_traffic>(.*?)<\/ht:approx_traffic>/);
      const pubMatch = block.match(/<pubDate>(.*?)<\/pubDate>/);
      const topic = titleMatch?.[1]?.trim();
      if (!topic) continue;

      const numericTraffic = trafficMatch?.[1]
        ? Number(trafficMatch[1].replace(/[^0-9]/g, "")) || null
        : null;

      insertObs.run(
        crypto.randomUUID(),
        "google_trends_rss",
        "Google Trends Daily RSS",
        rssUrl,
        topic,
        "US",
        "Rising Search",
        "Approx Search Volume",
        numericTraffic,
        "searches+",
        "Public Google Trends Daily RSS feed (US)",
        pubMatch?.[1] || now,
        now,
        now
      );
      insertedCount++;
    }
    db.prepare(
      `UPDATE trend_sources SET last_collected_at = ?, freshness_state = 'fresh', last_error = NULL WHERE id = 'google_trends_rss'`
    ).run(now);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Google Trends RSS fetch failed";
    errors.push(`Google Trends RSS: ${msg}`);
    db.prepare(
      `UPDATE trend_sources SET freshness_state = 'error', last_error = ? WHERE id = 'google_trends_rss'`
    ).run(msg);
  }

  return {
    sources: ensureTrendSources(),
    insertedCount,
    errors,
  };
}

export function importTrendCsvRows(
  rows: Array<{
    topic: string;
    region?: string;
    category?: string;
    metricName?: string;
    metricValue?: number | null;
  }>
): number {
  ensureTrendSources();
  const db = getDb();
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO trend_observations (
      id, source_id, source_name, source_url, topic, region, category,
      metric_name, metric_value, metric_unit, data_class, methodology,
      published_at, observed_at, collected_at
    ) VALUES (?, 'manual_csv', 'Contributor CSV Import', 'local://csv-import', ?, ?, ?, ?, ?, 'units', 'Observed', 'User-imported marketplace trend CSV', ?, ?, ?)`
  );

  let count = 0;
  for (const r of rows) {
    if (!r.topic.trim()) continue;
    insert.run(
      crypto.randomUUID(),
      r.topic.trim(),
      r.region || "Global",
      r.category || "Contributor Import",
      r.metricName || "Imported Signal",
      r.metricValue ?? null,
      now,
      now,
      now
    );
    count++;
  }

  db.prepare(
    `UPDATE trend_sources SET last_collected_at = ?, freshness_state = 'fresh', last_error = NULL WHERE id = 'manual_csv'`
  ).run(now);
  return count;
}

export function exploreKeywords(seed: string): KeywordSuggestion[] {
  const clean = seed.trim().toLowerCase();
  if (!clean) return [];

  const observed = listTrendObservations({ q: clean, limit: 10 });
  const suggestions: KeywordSuggestion[] = [
    {
      term: clean,
      type: "seed",
      trendSignal:
        observed.length > 0
          ? `${observed.length} matching observed trend signal(s)`
          : "No direct match in current trend cache",
      competitionEstimate: clean.split(/\s+/).length >= 3 ? "Low" : "High",
      dataClass: observed.length > 0 ? "Observed" : "Estimated",
      sourceNote:
        observed.length > 0
          ? `Matched ${observed[0].sourceName}`
          : "Heuristic based on term specificity (no external search-volume API connected)",
    },
  ];

  for (const obs of observed) {
    if (obs.topic.toLowerCase() !== clean) {
      suggestions.push({
        term: obs.topic.toLowerCase(),
        type: "observed_trend",
        trendSignal: obs.metricValue
          ? `${obs.metricValue.toLocaleString()} ${obs.metricUnit || ""}`.trim()
          : obs.metricName,
        competitionEstimate: "Medium",
        dataClass: "Observed",
        sourceNote: `${obs.sourceName} (${obs.observedAt.slice(0, 10)})`,
      });
    }
  }

  const commercialModifiers = [
    "minimalist background",
    "isolated vector",
    "modern workspace concept",
    "flat illustration",
    "copy space banner",
    "sustainable technology",
  ];

  for (const mod of commercialModifiers) {
    const combined = `${clean} ${mod}`;
    suggestions.push({
      term: combined,
      type: combined.split(/\s+/).length >= 3 ? "long_tail" : "commercial_intent",
      trendSignal: "Commercial stock modifier",
      competitionEstimate: "Low",
      dataClass: "Estimated",
      sourceNote: "Long-tail stock composition heuristic (not an external search-volume metric)",
    });
  }

  return suggestions;
}

export function buildOpportunitiesFromSignals(): OpportunityRecord[] {
  const obs = listTrendObservations({ limit: 20 });
  const db = getDb();
  const events = db
    .prepare(`SELECT title, event_date, region, lead_time_days FROM calendar_events ORDER BY event_date ASC LIMIT 5`)
    .all() as Array<{ title: string; event_date: string; region: string; lead_time_days: number }>;

  const opportunities: OpportunityRecord[] = [];

  for (const o of obs.slice(0, 8)) {
    const score = o.metricValue && o.metricValue > 50000 ? 82 : 68;
    opportunities.push({
      id: `opp-${o.id}`,
      concept: `${o.topic} — Commercial Stock Series`,
      rationale: `Observed rising public signal in ${o.sourceName} (${o.region}, ${o.observedAt.slice(0, 10)}). Focus on authentic, non-trademarked conceptual visuals.`,
      sources: [o.sourceName],
      demandSignal: o.metricValue
        ? `${o.metricValue.toLocaleString()} ${o.metricUnit || ""}`.trim()
        : o.metricName,
      competitionEstimate: o.topic.split(/\s+/).length >= 2 ? "Medium" : "High",
      recommendedAssetTypes: ["Photography", "Vector Illustration"],
      targetMarketplaces: ["Adobe Stock", "Shutterstock", "Freepik"],
      suggestedKeywords: [
        o.topic.toLowerCase(),
        "concept",
        "modern",
        "background",
        "copy space",
      ],
      opportunityScore: score,
      confidence: 0.72,
      freshness: `Collected ${o.collectedAt.slice(0, 10)}`,
      dataClass: "Observed",
    });
  }

  for (const ev of events) {
    opportunities.push({
      id: `opp-cal-${ev.title}`,
      concept: `${ev.title} (${ev.region}) — Seasonal Preparation`,
      rationale: `Upcoming calendar event on ${ev.event_date}. Recommended ${ev.lead_time_days}-day contributor lead time for indexing.`,
      sources: ["Trend Calendar"],
      demandSignal: `Event date: ${ev.event_date}`,
      competitionEstimate: "Medium",
      recommendedAssetTypes: ["Vector Banner", "Lifestyle Photo"],
      targetMarketplaces: ["Adobe Stock", "Vecteezy", "Freepik"],
      suggestedKeywords: [ev.title.toLowerCase(), "seasonal", "banner", "celebration"],
      opportunityScore: 74,
      confidence: 0.65,
      freshness: "Calendar-derived",
      dataClass: "Estimated",
    });
  }

  return opportunities;
}

export async function generateDailyContentIdeas(): Promise<
  Array<{
    id: string;
    title: string;
    concept: string;
    targetAssetTypes: string[];
    palette: string[];
    marketplaceFit: string[];
    rationale: string;
    dataClass: DataClass;
  }>
> {
  const opps = buildOpportunitiesFromSignals().slice(0, 5);
  const cred = resolveNextGroqCredential();

  if (cred.apiKey && opps.length > 0) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cred.apiKey}`,
        },
        body: JSON.stringify({
          model: cred.textModel,
          temperature: 0.5,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "Generate original, trademark-free stock photography/vector briefs from the provided observed signals. Return JSON: { ideas: [{ title, concept, targetAssetTypes: string[], palette: string[], marketplaceFit: string[], rationale }] }",
            },
            {
              role: "user",
              content: `Signals: ${opps.map((o) => o.concept).join("; ")}`,
            },
          ],
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content) as {
            ideas?: Array<{
              title: string;
              concept: string;
              targetAssetTypes?: string[];
              palette?: string[];
              marketplaceFit?: string[];
              rationale?: string;
            }>;
          };
          if (parsed.ideas && parsed.ideas.length > 0) {
            return parsed.ideas.map((idea, idx) => ({
              id: `ai-idea-${idx}`,
              title: idea.title,
              concept: idea.concept,
              targetAssetTypes: idea.targetAssetTypes || ["Photography", "Vector"],
              palette: idea.palette || ["#0B1020", "#43D9FF", "#F8FAFC"],
              marketplaceFit: idea.marketplaceFit || ["Adobe Stock", "Shutterstock"],
              rationale: idea.rationale || "Derived from current observed trend signals.",
              dataClass: "Estimated",
            }));
          }
        }
      }
    } catch {
      // Fall back to deterministic briefs below
    }
  }

  if (opps.length > 0) {
    return opps.map((o) => ({
      id: o.id,
      title: o.concept,
      concept: `Create an original, uncluttered composition illustrating "${o.concept}" with generous copy space and no recognizable logos.`,
      targetAssetTypes: o.recommendedAssetTypes,
      palette: ["#0F172A", "#06B6D4", "#F1F5F9"],
      marketplaceFit: o.targetMarketplaces,
      rationale: o.rationale,
      dataClass: "Estimated",
    }));
  }

  return [
    {
      id: "evergreen-1",
      title: "Clean Workspace & Remote Productivity (Evergreen)",
      concept:
        "Minimalist overhead desk composition with warm natural light, notebook, and clean negative space for editorial headlines.",
      targetAssetTypes: ["Photography", "Mockup"],
      palette: ["#F5F5F4", "#D6D3D1", "#1E293B"],
      marketplaceFit: ["Adobe Stock", "Shutterstock", "iStock"],
      rationale: "Evergreen commercial brief (refresh Trend Intelligence to incorporate live signals).",
      dataClass: "Estimated",
    },
    {
      id: "evergreen-2",
      title: "Renewable Energy & Grid Infrastructure Icons (Evergreen)",
      concept:
        "Consistent 2px stroke vector icon set covering solar microgrids, battery storage, and EV charging with outlined paths.",
      targetAssetTypes: ["SVG", "EPS Vector"],
      palette: ["#10B981", "#0EA5E9", "#0F172A"],
      marketplaceFit: ["Freepik", "Vecteezy", "Adobe Stock"],
      rationale: "Evergreen vector brief; ensure all strokes are expanded and text is outlined.",
      dataClass: "Estimated",
    },
  ];
}
