import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  addEarningsRecords,
  listEarnings,
} from "@/lib/services/creator-ops-service";

export async function GET() {
  return NextResponse.json(listEarnings());
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    action?: "manual" | "csv_import";
    marketplace?: string;
    amount?: number;
    currency?: string;
    downloads?: number;
    periodDate?: string;
    notes?: string;
    csvText?: string;
  };

  if (body.action === "csv_import" && body.csvText) {
    const lines = body.csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const rows = lines
      .filter((l, i) => !(i === 0 && l.toLowerCase().startsWith("marketplace")))
      .map((line) => {
        const [marketplace, amount, currency, downloads, periodDate, notes] = line
          .split(",")
          .map((c) => c.trim());
        return {
          marketplace: marketplace || "Unknown",
          amount: Number(amount),
          currency: currency || "USD",
          downloads: Number(downloads || "0"),
          periodDate: periodDate || new Date().toISOString().slice(0, 10),
          source: "csv_import" as const,
          notes: notes || "",
        };
      });
    const inserted = addEarningsRecords(rows);
    return NextResponse.json({ inserted, ...listEarnings() }, { status: 201 });
  }

  if (!body.marketplace?.trim() || body.amount === undefined) {
    return NextResponse.json(
      { error: "marketplace and amount are required." },
      { status: 400 }
    );
  }

  addEarningsRecords([
    {
      marketplace: body.marketplace.trim(),
      amount: Number(body.amount),
      currency: body.currency || "USD",
      downloads: Number(body.downloads || 0),
      periodDate: body.periodDate || new Date().toISOString().slice(0, 10),
      source: "manual",
      notes: body.notes || "",
    },
  ]);

  return NextResponse.json(listEarnings(), { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required." }, { status: 400 });
  getDb().prepare(`DELETE FROM earnings_records WHERE id = ?`).run(id);
  return NextResponse.json(listEarnings());
}
