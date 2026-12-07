import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  deleteAssetById,
  generateAndSaveMetadata,
  runFullAssetAnalysis,
} from "@/lib/services/asset-service";

const BulkActionSchema = z.object({
  action: z.enum(["analyze", "generate_metadata", "delete"]),
  assetIds: z.array(z.string().min(1)).min(1).max(100),
  marketplaceId: z.string().default("adobe_stock"),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = BulkActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid bulk action payload." }, { status: 400 });
  }

  const results: Array<{ assetId: string; ok: boolean; error?: string }> = [];

  for (const assetId of parsed.data.assetIds) {
    try {
      if (parsed.data.action === "analyze") {
        await runFullAssetAnalysis(assetId);
      } else if (parsed.data.action === "generate_metadata") {
        await generateAndSaveMetadata({
          assetId,
          marketplaceId: parsed.data.marketplaceId,
          language: "en",
        });
      } else if (parsed.data.action === "delete") {
        const deleted = deleteAssetById(assetId);
        if (!deleted) throw new Error("Asset not found.");
      }
      results.push({ assetId, ok: true });
    } catch (err) {
      results.push({
        assetId,
        ok: false,
        error: err instanceof Error ? err.message : "Operation failed.",
      });
    }
  }

  return NextResponse.json({
    action: parsed.data.action,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  });
}
