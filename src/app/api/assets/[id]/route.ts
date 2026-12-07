import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  deleteAssetById,
  getAssessmentsForAsset,
  getAssetById,
  getLatestReportForAsset,
  getMetadataSetsForAsset,
  getSimilarityMatchesForAsset,
} from "@/lib/services/asset-service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const { id } = await context.params;
    const asset = getAssetById(id);
    if (!asset) {
      return NextResponse.json({ error: "Asset not found." }, { status: 404 });
    }

    return NextResponse.json({
      asset,
      report: getLatestReportForAsset(id),
      metadataSets: getMetadataSetsForAsset(id),
      assessments: getAssessmentsForAsset(id),
      duplicates: getSimilarityMatchesForAsset(id),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load asset." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const { id } = await context.params;
    const deleted = deleteAssetById(id);
    if (!deleted) {
      return NextResponse.json({ error: "Asset not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete asset." },
      { status: 500 }
    );
  }
}
