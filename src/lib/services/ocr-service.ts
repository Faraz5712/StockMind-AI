import { createWorker } from "tesseract.js";

export interface OcrExtractionResult {
  ok: boolean;
  text: string;
  confidence: number | null;
  engine: string;
  error?: string;
}

export async function extractTextFromScreenshot(buffer: Buffer): Promise<OcrExtractionResult> {
  if (!buffer || buffer.length === 0) {
    return {
      ok: false,
      text: "",
      confidence: null,
      engine: "tesseract.js",
      error: "Empty image buffer.",
    };
  }

  const worker = await createWorker("eng");
  try {
    const { data } = await worker.recognize(buffer);
    const cleaned = (data.text || "").trim();
    return {
      ok: true,
      text: cleaned,
      confidence: typeof data.confidence === "number" ? Math.round(data.confidence) : null,
      engine: "tesseract.js (eng)",
    };
  } catch (err) {
    return {
      ok: false,
      text: "",
      confidence: null,
      engine: "tesseract.js",
      error: err instanceof Error ? err.message : "OCR extraction failed.",
    };
  } finally {
    await worker.terminate();
  }
}
