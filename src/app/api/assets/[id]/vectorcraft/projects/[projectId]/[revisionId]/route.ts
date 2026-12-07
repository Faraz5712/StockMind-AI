import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { getVectorCraftProjectRevision } from "@/lib/services/vectorcraft-service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string; projectId: string; revisionId: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id, projectId, revisionId } = await context.params;
  const revision = getVectorCraftProjectRevision(id, projectId, revisionId);
  if (!revision || !fs.existsSync(revision.storagePath)) {
    return NextResponse.json({ error: "VectorCraft project revision not found." }, { status: 404 });
  }

  try {
    return new NextResponse(fs.readFileSync(revision.storagePath), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${revision.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not read VectorCraft project." },
      { status: 500 }
    );
  }
}
