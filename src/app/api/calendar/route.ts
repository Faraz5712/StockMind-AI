import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { ensureAndListCalendarEvents } from "@/lib/services/creator-ops-service";

export async function GET() {
  return NextResponse.json({ events: ensureAndListCalendarEvents() });
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    title?: string;
    eventDate?: string;
    region?: string;
    category?: string;
    leadTimeDays?: number;
    assetTypes?: string[];
  };
  if (!body.title?.trim() || !body.eventDate?.trim()) {
    return NextResponse.json({ error: "title and eventDate required." }, { status: 400 });
  }
  const db = getDb();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO calendar_events (id, title, event_date, region, category, lead_time_days, asset_types_json, source, notes, is_custom, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'User Custom Event', '', 1, ?)`
  ).run(
    id,
    body.title.trim(),
    body.eventDate.trim(),
    body.region || "Global",
    body.category || "Custom",
    Number(body.leadTimeDays || 45),
    JSON.stringify(body.assetTypes || ["Vector", "Photography"]),
    new Date().toISOString()
  );
  return NextResponse.json({ id, events: ensureAndListCalendarEvents() }, { status: 201 });
}
