import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  generateAndSaveMetadata,
  getMetadataSetsForAsset,
  saveMetadataSet,
} from "@/lib/services/asset-service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await context.params;
  const sets = getMetadataSetsForAsset(id);
  const db = getDb();
  const revisions = db
    .prepare(
      `SELECT r.*, m.marketplace, m.language
       FROM metadata_revisions r
       JOIN metadata_sets m ON m.id = r.metadata_set_id
       WHERE m.asset_id = ?
       ORDER BY r.created_at DESC
       LIMIT 30`
    )
    .all(id) as Record<string, unknown>[];

  return NextResponse.json({
    metadataSets: sets,
    revisions: revisions.map((r) => ({
      id: String(r.id),
      metadataSetId: String(r.metadata_set_id),
      marketplace: String(r.marketplace),
      language: String(r.language),
      revisionNumber: Number(r.revision_number),
      title: String(r.title),
      description: String(r.description),
      keywords: JSON.parse(String(r.keywords_json || "[]")) as string[],
      category: r.category === null ? null : String(r.category),
      source: String(r.source),
      createdAt: String(r.created_at),
    })),
  });
}

const MetadataRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    marketplaceId: z.string().min(1),
    language: z.string().default("en"),
    omitDescription: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("save"),
    marketplaceId: z.string().min(1),
    language: z.string().default("en"),
    title: z.string(),
    description: z.string().default(""),
    keywords: z.array(z.string()),
    category: z.string().nullable().default(null),
    isAiGeneratedDisclosed: z.boolean().default(false),
  }),
]);

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = MetadataRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid metadata request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.action === "generate") {
      const result = await generateAndSaveMetadata({
        assetId: id,
        marketplaceId: parsed.data.marketplaceId,
        language: parsed.data.language,
        omitDescription: parsed.data.omitDescription,
      });
      return NextResponse.json({
        metadata: result.metadata,
        generation: {
          usedFallback: result.usedFallback,
          error: result.errorSafe,
        },
      });
    }

    const saved = saveMetadataSet({
      assetId: id,
      marketplaceId: parsed.data.marketplaceId,
      language: parsed.data.language,
      title: parsed.data.title,
      description: parsed.data.description,
      keywords: parsed.data.keywords,
      category: parsed.data.category,
      isAiGeneratedDisclosed: parsed.data.isAiGeneratedDisclosed,
      modelId: null,
      source: "manual_edit",
    });
    return NextResponse.json({ metadata: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Metadata operation failed." },
      { status: 500 }
    );
  }
}
