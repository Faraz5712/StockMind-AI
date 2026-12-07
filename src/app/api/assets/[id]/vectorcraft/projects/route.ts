import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { getMaxUploadBytes } from "@/lib/file-validation";
import { getAssetById } from "@/lib/services/asset-service";
import {
  listVectorCraftProjects,
  saveVectorCraftProject,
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
    return NextResponse.json({ projects: listVectorCraftProjects(id) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not list VectorCraft projects." },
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
      return NextResponse.json({ error: "Project upload exceeds the maximum allowed size." }, { status: 413 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "A native VectorCraft project file is required." }, { status: 400 });
    }
    if (file.size > getMaxUploadBytes()) {
      return NextResponse.json({ error: "Project upload exceeds the maximum allowed size." }, { status: 413 });
    }

    const projectName = String(formData.get("projectName") || file.name);
    const projectIdValue = formData.get("projectId");
    const projectId = typeof projectIdValue === "string" && projectIdValue ? projectIdValue : undefined;
    const saved = saveVectorCraftProject(
      id,
      file.name,
      projectName,
      Buffer.from(await file.arrayBuffer()),
      projectId
    );
    return NextResponse.json(saved, { status: saved.duplicate ? 200 : 201 });
  } catch (error) {
    const status = error instanceof VectorCraftServiceError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save VectorCraft project." },
      { status }
    );
  }
}
