import { NextRequest, NextResponse } from "next/server";
import { runFullAssetAnalysis } from "@/lib/services/asset-service";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const result = await runFullAssetAnalysis(id);
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Analysis failed.";
    return NextResponse.json(
      { error: msg },
      { status: msg === "Asset not found." ? 404 : 500 }
    );
  }
}
