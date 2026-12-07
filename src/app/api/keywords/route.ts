import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { exploreKeywords } from "@/lib/services/trend-service";

export async function GET(req: NextRequest) {
  const seed = req.nextUrl.searchParams.get("q") || "";
  const suggestions = seed ? exploreKeywords(seed) : [];
  const db = getDb();
  const collections = db
    .prepare(`SELECT * FROM keyword_collections ORDER BY created_at DESC LIMIT 20`)
    .all() as Record<string, unknown>[];

  return NextResponse.json({
    suggestions,
    collections: collections.map((c) => ({
      id: String(c.id),
      name: String(c.name),
      seedKeyword: String(c.seed_keyword),
      terms: JSON.parse(String(c.terms_json || "[]")) as string[],
      marketplace: String(c.marketplace),
      createdAt: String(c.created_at),
    })),
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    name?: string;
    seedKeyword?: string;
    terms?: string[];
    marketplace?: string;
  };
  if (!body.name?.trim() || !body.seedKeyword?.trim()) {
    return NextResponse.json({ error: "name and seedKeyword required." }, { status: 400 });
  }
  const db = getDb();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO keyword_collections (id, name, seed_keyword, terms_json, marketplace, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    body.name.trim(),
    body.seedKeyword.trim(),
    JSON.stringify(body.terms || []),
    body.marketplace || "all",
    new Date().toISOString()
  );
  return NextResponse.json({ id, ok: true }, { status: 201 });
}
