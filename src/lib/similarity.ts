import sharp from "sharp";
import { getDb } from "./db";
import type { AssetRecord, SimilarityMatch } from "./types";

export const EMBEDDING_MODEL_ID = "sharp-spatial-rgb-edge-v1";

export function hammingDistanceHex64(hexA: string, hexB: string): number | null {
  if (hexA.length !== 16 || hexB.length !== 16) return null;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const a = parseInt(hexA[i], 16);
    const b = parseInt(hexB[i], 16);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    let xor = a ^ b;
    while (xor > 0) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

/**
 * Computes a local 64-dimensional L2-normalized visual feature embedding
 * (4x4 RGB color grid = 48 dims + 4x4 luminance spatial grid = 16 dims).
 * Works 100% locally via sharp without external paid APIs.
 */
export async function computeVisualFeatureEmbedding(buffer: Buffer): Promise<number[] | null> {
  try {
    const { data: rgb } = await sharp(buffer, { limitInputPixels: 268402689 })
      .removeAlpha()
      .resize(4, 4, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const { data: gray } = await sharp(buffer, { limitInputPixels: 268402689 })
      .grayscale()
      .resize(4, 4, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const rawVec: number[] = [];
    for (let i = 0; i < rgb.length; i++) {
      rawVec.push(rgb[i] / 255);
    }
    for (let i = 0; i < gray.length; i++) {
      rawVec.push(gray[i] / 255);
    }

    const norm = Math.sqrt(rawVec.reduce((acc, v) => acc + v * v, 0));
    if (norm === 0) return null;
    return rawVec.map((v) => Number((v / norm).toFixed(6)));
  } catch {
    return null;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : null;
}

export function saveAssetEmbedding(assetId: string, vector: number[]): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO similarity_embeddings (asset_id, model_id, vector_json, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(asset_id) DO UPDATE SET
       model_id = excluded.model_id,
       vector_json = excluded.vector_json,
       created_at = excluded.created_at`
  ).run(assetId, EMBEDDING_MODEL_ID, JSON.stringify(vector), new Date().toISOString());
}

export const INTERNAL_COVERAGE_NOTE =
  "Searched your private StockMind AI library (exact SHA-256 + 64-bit dHash + local 64-dim spatial color/luminance embedding; neural CLIP model is not bundled). External marketplace reverse-image indexes are not connected.";

export function findInternalDuplicates(target: AssetRecord): SimilarityMatch[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.id, a.original_filename, a.sha256, a.dhash, e.vector_json
       FROM assets a
       LEFT JOIN similarity_embeddings e ON e.asset_id = a.id
       WHERE a.id != ?`
    )
    .all(target.id) as Array<{
    id: string;
    original_filename: string;
    sha256: string;
    dhash: string | null;
    vector_json: string | null;
  }>;

  const targetEmbRow = db
    .prepare(`SELECT vector_json FROM similarity_embeddings WHERE asset_id = ?`)
    .get(target.id) as { vector_json: string } | undefined;
  const targetVec = targetEmbRow ? (JSON.parse(targetEmbRow.vector_json) as number[]) : null;

  const now = new Date().toISOString();
  const matches: SimilarityMatch[] = [];

  for (const row of rows) {
    if (row.sha256 === target.sha256) {
      matches.push({
        id: crypto.randomUUID(),
        assetId: target.id,
        candidateAssetId: row.id,
        candidateFilename: row.original_filename,
        sourceProvider: "Internal Library (SHA-256)",
        candidateUrl: null,
        matchType: "exact",
        similarityScore: 100,
        hammingDistance: 0,
        dataClass: "Verified",
        coverageNote: INTERNAL_COVERAGE_NOTE,
        observedAt: now,
        dismissed: false,
      });
      continue;
    }

    let matchedByDhash = false;
    if (target.dhash && row.dhash) {
      const dist = hammingDistanceHex64(target.dhash, row.dhash);
      if (dist !== null && dist <= 12) {
        matchedByDhash = true;
        const score = Math.round(((64 - dist) / 64) * 100);
        matches.push({
          id: crypto.randomUUID(),
          assetId: target.id,
          candidateAssetId: row.id,
          candidateFilename: row.original_filename,
          sourceProvider: "Internal Library (dHash)",
          candidateUrl: null,
          matchType: dist <= 5 ? "near_duplicate" : "visual_similarity",
          similarityScore: score,
          hammingDistance: dist,
          dataClass: "Estimated",
          coverageNote: INTERNAL_COVERAGE_NOTE,
          observedAt: now,
          dismissed: false,
        });
      }
    }

    if (!matchedByDhash && targetVec && row.vector_json) {
      const candVec = JSON.parse(row.vector_json) as number[];
      const cos = cosineSimilarity(targetVec, candVec);
      if (cos !== null && cos >= 0.93) {
        matches.push({
          id: crypto.randomUUID(),
          assetId: target.id,
          candidateAssetId: row.id,
          candidateFilename: row.original_filename,
          sourceProvider: `Internal Library (${EMBEDDING_MODEL_ID})`,
          candidateUrl: null,
          matchType: "visual_similarity",
          similarityScore: Math.round(cos * 100),
          hammingDistance: null,
          dataClass: "Estimated",
          coverageNote: INTERNAL_COVERAGE_NOTE,
          observedAt: now,
          dismissed: false,
        });
      }
    }
  }

  matches.sort((a, b) => b.similarityScore - a.similarityScore);
  return matches;
}

export function persistSimilarityMatches(assetId: string, matches: SimilarityMatch[]): void {
  const db = getDb();
  db.prepare(`DELETE FROM similarity_matches WHERE asset_id = ? AND dismissed = 0`).run(assetId);
  const insert = db.prepare(
    `INSERT INTO similarity_matches (
      id, asset_id, candidate_asset_id, candidate_filename, source_provider,
      candidate_url, match_type, similarity_score, hamming_distance, data_class,
      coverage_note, observed_at, dismissed
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  );

  for (const m of matches) {
    insert.run(
      m.id,
      m.assetId,
      m.candidateAssetId,
      m.candidateFilename,
      m.sourceProvider,
      m.candidateUrl,
      m.matchType,
      m.similarityScore,
      m.hammingDistance,
      m.dataClass,
      m.coverageNote,
      m.observedAt
    );
  }
}
