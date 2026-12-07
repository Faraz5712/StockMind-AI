import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { autoFixIssuesWithGroq } from "@/lib/ai/groq-provider";
import { getMarketplaceProfile, MARKETPLACE_PROFILES } from "@/lib/marketplaces/profiles";
import {
  getAssetById,
  getLatestReportForAsset,
  getMetadataSetsForAsset,
  saveMetadataSet,
} from "@/lib/services/asset-service";

export async function POST(
  req: NextRequest,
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

    const body = (await req.json().catch(() => ({}))) as { marketplaceId?: string };
    const profile =
      getMarketplaceProfile(body.marketplaceId || "adobe_stock") || MARKETPLACE_PROFILES[0];
    const report = getLatestReportForAsset(id);
    const existingMeta = getMetadataSetsForAsset(id).find(
      (m) => m.marketplace === profile.id
    );

    const fix = await autoFixIssuesWithGroq({
      asset,
      findings: (report?.findings || []).map((f) => ({
        title: f.title,
        severity: f.severity,
        explanation: f.explanation,
        recommendation: f.recommendation,
      })),
      existingTitle: existingMeta?.title || "",
      existingKeywords: existingMeta?.keywords || [],
      marketplaceName: profile.name,
      titleMaxLength: profile.titleMaxLength,
      maxKeywords: profile.maxKeywords,
    });

    const updated = saveMetadataSet({
      assetId: id,
      marketplaceId: profile.id,
      language: existingMeta?.language || "en",
      title: fix.fixedTitle,
      description: existingMeta?.description || "",
      keywords: fix.fixedKeywords,
      category: existingMeta?.category || null,
      isAiGeneratedDisclosed: existingMeta?.isAiGeneratedDisclosed ?? false,
      modelId: fix.modelId,
      source: "groq_autofix",
    });

    return NextResponse.json({
      ok: true,
      resolutionSummary: fix.resolutionSummary,
      metadata: updated,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Groq auto-fix failed." },
      { status: 400 }
    );
  }
}
