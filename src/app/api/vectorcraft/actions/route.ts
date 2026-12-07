import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { parseVcActionsText, VECTORCRAFT_LIMITS } from "@/lib/vectorcraft-batch";
import {
  deleteVectorCraftAction,
  deleteVectorCraftActionSet,
  listVectorCraftActionSets,
  saveVectorCraftActionSet,
  VectorCraftServiceError,
} from "@/lib/services/vectorcraft-service";

export async function GET() {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    return NextResponse.json({ actionSets: listVectorCraftActionSets() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load saved VectorCraft actions." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const body = (await req.json()) as {
      rawVcactions?: unknown;
      setName?: unknown;
      source?: unknown;
    };
    const rawVcactions = typeof body.rawVcactions === "string" ? body.rawVcactions : "";
    if (!rawVcactions) {
      return NextResponse.json({ error: "Missing .vcactions content." }, { status: 400 });
    }
    if (Buffer.byteLength(rawVcactions, "utf8") > VECTORCRAFT_LIMITS.maxActionFileBytes) {
      return NextResponse.json(
        { error: "Action set exceeds VectorCraft's 8 MiB limit." },
        { status: 413 }
      );
    }

    const fallbackName =
      typeof body.setName === "string" && body.setName.trim()
        ? body.setName.trim()
        : "Saved Action Set";
    const parsed = parseVcActionsText(rawVcactions, fallbackName);
    const source = body.source === "editor_sync" ? "editor_sync" : "uploaded_vcactions";

    const saved = saveVectorCraftActionSet({
      name: parsed.setName,
      source,
      actions: parsed.actions,
      rawVcactions,
    });

    return NextResponse.json({ actionSet: saved }, { status: 201 });
  } catch (error) {
    const status = error instanceof VectorCraftServiceError ? error.status : 400;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save VectorCraft action set." },
      { status }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const id = req.nextUrl.searchParams.get("id") || "";
  if (!id) return NextResponse.json({ error: "Action set id is required." }, { status: 400 });

  const actionName = req.nextUrl.searchParams.get("actionName");
  if (actionName !== null) {
    if (!actionName.trim()) {
      return NextResponse.json({ error: "Action name is required." }, { status: 400 });
    }
    try {
      const actionSet = deleteVectorCraftAction(id, actionName);
      if (actionSet === undefined) {
        return NextResponse.json({ error: "Saved action not found." }, { status: 404 });
      }
      return NextResponse.json({ deleted: true, actionSet });
    } catch (error) {
      const status = error instanceof VectorCraftServiceError ? error.status : 500;
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Could not delete the saved action." },
        { status }
      );
    }
  }

  const deleted = deleteVectorCraftActionSet(id);
  if (!deleted) {
    return NextResponse.json({ error: "Action set not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
