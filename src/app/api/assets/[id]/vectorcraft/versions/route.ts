import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { getMaxUploadBytes } from "@/lib/file-validation";
import { getAssetById } from "@/lib/services/asset-service";
import {
  listVectorCraftAssetEdits,
  saveVectorCraftArtwork,
  VectorCraftServiceError,
} from "@/lib/services/vectorcraft-service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await context.params;
  if (!getAssetById(id)) return NextResponse.json({ error: "Asset not found." }, { status: 404 });

  try {
    return NextResponse.json({ versions: listVectorCraftAssetEdits(id) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not list edited artwork." },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await context.params;
  try {
    const contentLength = Number(req.headers.get("content-length"));
    if (
      Number.isFinite(contentLength) &&
      contentLength > getMaxUploadBytes() + 1024 * 1024
    ) {
      return NextResponse.json({ error: "Artwork upload exceeds the maximum allowed size." }, { status: 413 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "An exported artwork file is required." }, { status: 400 });
    }
    if (file.size > getMaxUploadBytes()) {
      return NextResponse.json({ error: "Artwork upload exceeds the maximum allowed size." }, { status: 413 });
    }

    const saved = await saveVectorCraftArtwork(
      id,
      file.name,
      Buffer.from(await file.arrayBuffer())
    );
    return NextResponse.json(saved, { status: saved.duplicate ? 200 : 201 });
  } catch (error) {
    const status = error instanceof VectorCraftServiceError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save edited artwork." },
      { status }
    );
  }
}
