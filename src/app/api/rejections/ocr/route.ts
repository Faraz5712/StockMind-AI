import { NextRequest, NextResponse } from "next/server";
import { validateUploadedFile } from "@/lib/file-validation";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { extractTextFromScreenshot } from "@/lib/services/ocr-service";

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const formData = await req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Screenshot file is required." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const validation = validateUploadedFile(file.name, buffer);
  if (!validation.valid || validation.assetKind !== "raster") {
    return NextResponse.json(
      { error: validation.error || "Only PNG, JPEG, or WebP screenshots are supported for OCR." },
      { status: 400 }
    );
  }

  const ocr = await extractTextFromScreenshot(buffer);
  return NextResponse.json(ocr, { status: ocr.ok ? 200 : 500 });
}
