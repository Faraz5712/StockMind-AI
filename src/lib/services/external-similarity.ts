import { getDb } from "../db";
import { getAssetById, getLatestReportForAsset } from "./asset-service";
import type { SimilarityMatch } from "../types";

export interface ExternalProviderCoverage {
  provider: string;
  status: "connected" | "unavailable";
  coverageNote: string;
}

export const EXTERNAL_PROVIDER_MATRIX: ExternalProviderCoverage[] = [
  {
    provider: "Wikimedia Commons Public Search API",
    status: "connected",
    coverageNote:
      "Searches public-domain / CC-licensed Wikimedia Commons titles & descriptions using asset subject tags.",
  },
  {
    provider: "Adobe Stock / Shutterstock Reverse Image",
    status: "unavailable",
    coverageNote:
      "Public reverse-image search API is not configured/authorized; StockMind AI never scrapes protected portals.",
  },
];

export async function runExternalSimilaritySearch(assetId: string): Promise<{
  matches: SimilarityMatch[];
  providers: ExternalProviderCoverage[];
  queryUsed: string;
}> {
  const asset = getAssetById(assetId);
  if (!asset) throw new Error("Asset not found.");

  const report = getLatestReportForAsset(assetId);
  const rawTerms =
    report?.subjectTags && report.subjectTags.length > 0
      ? report.subjectTags.slice(0, 3)
      : asset.originalFilename
          .replace(/\.[^.]+$/, "")
          .split(/[_-\s]+/)
          .filter((w) => w.length > 2)
          .slice(0, 3);

  const queryUsed = rawTerms.join(" ") || "stock illustration";
  const now = new Date().toISOString();
  const matches: SimilarityMatch[] = [];

  try {
    const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6&srlimit=5&format=json&srsearch=${encodeURIComponent(
      queryUsed
    )}`;
    const res = await fetch(apiUrl, {
      headers: { "User-Agent": "StockMindAI/1.0" },
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        query?: { search?: Array<{ title: string; pageid: number }> };
      };
      const results = data.query?.search || [];
      for (const r of results) {
        matches.push({
          id: crypto.randomUUID(),
          assetId,
          candidateAssetId: null,
          candidateFilename: r.title,
          sourceProvider: "Wikimedia Commons (Public API)",
          candidateUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(
            r.title.replace(/ /g, "_")
          )}`,
          matchType: "visual_similarity",
          similarityScore: 45,
          hammingDistance: null,
          dataClass: "Observed",
          coverageNote:
            "Tag/metadata search against Wikimedia Commons only (not a pixel-level global reverse-image index).",
          observedAt: now,
          dismissed: false,
        });
      }
    }
  } catch {
    // Graceful network failure: return empty matches with coverage notice
  }

  if (matches.length > 0) {
    const db = getDb();
    db.prepare(
      `DELETE FROM similarity_matches WHERE asset_id = ? AND source_provider = 'Wikimedia Commons (Public API)'`
    ).run(assetId);
    const insert = db.prepare(
      `INSERT INTO similarity_matches (
        id, asset_id, candidate_asset_id, candidate_filename, source_provider,
        candidate_url, match_type, similarity_score, hamming_distance, data_class,
        coverage_note, observed_at, dismissed
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0)`
    );
    for (const m of matches) {
      insert.run(
        m.id,
        m.assetId,
        m.candidateFilename,
        m.sourceProvider,
        m.candidateUrl,
        m.matchType,
        m.similarityScore,
        m.dataClass,
        m.coverageNote,
        m.observedAt
      );
    }
  }

  return {
    matches,
    providers: EXTERNAL_PROVIDER_MATRIX,
    queryUsed,
  };
}
