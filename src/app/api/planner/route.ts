import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";

const CreatePlannerSchema = z.object({
  title: z.string().min(1).max(200),
  columnStatus: z
    .enum([
      "Idea",
      "To Create",
      "Created",
      "To Inspect",
      "Fix Needed",
      "Metadata Ready",
      "Ready to Submit",
      "Submitted",
      "Accepted",
      "Rejected",
    ])
    .default("Idea"),
  assetId: z.string().nullable().default(null),
  marketplaces: z.array(z.string()).default([]),
  dueDate: z.string().nullable().default(null),
  tags: z.array(z.string()).default([]),
  notes: z.string().default(""),
});

export async function GET() {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM planner_items ORDER BY updated_at DESC`)
    .all() as Record<string, unknown>[];

  return NextResponse.json({
    items: rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      columnStatus: String(r.column_status),
      assetId: r.asset_id === null ? null : String(r.asset_id),
      marketplaces: JSON.parse(String(r.marketplaces_json || "[]")),
      dueDate: r.due_date === null ? null : String(r.due_date),
      tags: JSON.parse(String(r.tags_json || "[]")),
      notes: String(r.notes || ""),
      statusSource: String(r.status_source),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const parsed = CreatePlannerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid planner item." }, { status: 400 });
  }
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO planner_items (id, title, column_status, asset_id, marketplaces_json, due_date, tags_json, notes, status_source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`
  ).run(
    id,
    parsed.data.title,
    parsed.data.columnStatus,
    parsed.data.assetId,
    JSON.stringify(parsed.data.marketplaces),
    parsed.data.dueDate,
    JSON.stringify(parsed.data.tags),
    parsed.data.notes,
    now,
    now
  );
  return NextResponse.json({ id, ok: true }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const body = (await req.json()) as { id?: string; columnStatus?: string };
  if (!body.id || !body.columnStatus) {
    return NextResponse.json({ error: "id and columnStatus required." }, { status: 400 });
  }
  const db = getDb();
  db.prepare(`UPDATE planner_items SET column_status = ?, updated_at = ? WHERE id = ?`).run(
    body.columnStatus,
    new Date().toISOString(),
    body.id
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required." }, { status: 400 });
  getDb().prepare(`DELETE FROM planner_items WHERE id = ?`).run(id);
  return NextResponse.json({ ok: true });
}
