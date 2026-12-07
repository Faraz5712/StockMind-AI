import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { getAssetById } from "@/lib/services/asset-service";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await context.params;
  const asset = getAssetById(id);
  if (!asset) {
    return NextResponse.json({ error: "Asset not found." }, { status: 404 });
  }

  const variant = req.nextUrl.searchParams.get("variant") || "preview";
  let targetPath: string | null = null;
  let contentType = asset.detectedMime;

  if (variant === "thumb" && asset.thumbnailPath) {
    targetPath = asset.thumbnailPath;
    contentType = "image/webp";
  } else if (variant === "preview" && asset.previewPath) {
    targetPath = asset.previewPath;
    contentType = "image/webp";
  } else if (variant === "original" || !asset.previewPath) {
    targetPath = asset.originalPath;
  }

  if (!targetPath || !fs.existsSync(targetPath)) {
    return NextResponse.json({ error: "Preview not available." }, { status: 404 });
  }

  const bytes = fs.readFileSync(targetPath);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
