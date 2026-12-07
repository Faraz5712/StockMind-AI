import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getAssetById } from "@/lib/services/asset-service";
import { findInternalDuplicates, persistSimilarityMatches } from "@/lib/similarity";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const asset = getAssetById(id);
  if (!asset) {
    return NextResponse.json({ error: "Asset not found." }, { status: 404 });
  }
  const matches = findInternalDuplicates(asset);
  persistSimilarityMatches(id, matches);
  return NextResponse.json({ matches });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = (await req.json()) as { matchId?: string; dismissed?: boolean };
  if (!body.matchId) {
    return NextResponse.json({ error: "matchId required." }, { status: 400 });
  }
  const db = getDb();
  db.prepare(`UPDATE similarity_matches SET dismissed = ? WHERE id = ? AND asset_id = ?`).run(
    body.dismissed ? 1 : 0,
    body.matchId,
    id
  );
  return NextResponse.json({ ok: true });
}
