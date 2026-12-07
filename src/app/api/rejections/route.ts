import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  createRejectionRecord,
  listRejections,
} from "@/lib/services/creator-ops-service";

export async function GET() {
  return NextResponse.json(listRejections());
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    assetId?: string | null;
    marketplace?: string;
    rawReason?: string;
    notes?: string;
    rejectedAt?: string;
  };
  if (!body.marketplace?.trim() || !body.rawReason?.trim()) {
    return NextResponse.json(
      { error: "marketplace and rawReason are required." },
      { status: 400 }
    );
  }
  const created = createRejectionRecord({
    assetId: body.assetId || null,
    marketplace: body.marketplace.trim(),
    rawReason: body.rawReason.trim(),
    notes: body.notes || "",
    rejectedAt: body.rejectedAt,
  });
  return NextResponse.json({ created, ...listRejections() }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required." }, { status: 400 });
  getDb().prepare(`DELETE FROM rejection_records WHERE id = ?`).run(id);
  return NextResponse.json(listRejections());
}
