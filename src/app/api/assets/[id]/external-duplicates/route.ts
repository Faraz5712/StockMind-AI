import { NextRequest, NextResponse } from "next/server";
import { runExternalSimilaritySearch } from "@/lib/services/external-similarity";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const result = await runExternalSimilaritySearch(id);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "External similarity search failed." },
      { status: 404 }
    );
  }
}
