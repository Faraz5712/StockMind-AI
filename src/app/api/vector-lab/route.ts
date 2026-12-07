import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  createSafeSvgRepairCopy,
  inspectVectorAsset,
} from "@/lib/services/vector-lab-service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const downloadRepairId = req.nextUrl.searchParams.get("downloadRepairId");
  if (downloadRepairId) {
    const row = getDb()
      .prepare(`SELECT derivative_path FROM vector_repairs WHERE id = ?`)
      .get(downloadRepairId) as { derivative_path: string } | undefined;
    if (!row || !fs.existsSync(row.derivative_path)) {
      return NextResponse.json({ error: "Repair file not found." }, { status: 404 });
    }
    const content = fs.readFileSync(row.derivative_path);
    return new NextResponse(content, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml",
        "Content-Disposition": `attachment; filename="${path.basename(row.derivative_path)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  const assetId = req.nextUrl.searchParams.get("assetId");
  if (!assetId) {
    return NextResponse.json({ error: "assetId required." }, { status: 400 });
  }
  try {
    return NextResponse.json(await inspectVectorAsset(assetId));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Vector inspection failed." },
      { status: 404 }
    );
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as { assetId?: string };
  if (!body.assetId) {
    return NextResponse.json({ error: "assetId required." }, { status: 400 });
  }
  try {
    const repair = createSafeSvgRepairCopy(body.assetId);
    const details = await inspectVectorAsset(body.assetId);
    return NextResponse.json({ repair, details }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Vector repair failed." },
      { status: 400 }
    );
  }
}
