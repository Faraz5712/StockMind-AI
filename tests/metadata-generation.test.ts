import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDbForTests } from "@/lib/db";
import { generateMetadataWithGroq } from "@/lib/ai/groq-provider";
import { getGroqIntegrationStatus, updateGroqModelPreferences } from "@/lib/security/credentials";
import type { AssetRecord } from "@/lib/types";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stockmind-metadata-test-"));

const asset: AssetRecord = {
  id: "metadata-test-asset",
  userId: "local-contributor",
  originalFilename: "red-poppy-final.png",
  sanitizedFilename: "red-poppy-final.png",
  extension: ".png",
  detectedMime: "image/png",
  assetKind: "raster",
  fileSizeBytes: 1200,
  width: 1200,
  height: 800,
  megapixels: 0.96,
  aspectRatio: "3:2",
  colorSpace: "srgb",
  hasAlpha: false,
  sha256: "metadata-test-hash",
  dhash: null,
  originalPath: "C:\\assets\\red-poppy-final.png",
  previewPath: null,
  thumbnailPath: null,
  status: "uploaded",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.restoreAllMocks();
  closeDbForTests();
  process.env.STOCKMIND_DB_PATH = path.join(
    tmpRoot,
    `run-${Date.now()}-${Math.random()}`,
    "stockmind.db"
  );
  process.env.GROQ_API_KEY = "gsk_metadata_test_key_123456";
  delete process.env.GROQ_TEXT_MODEL;
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("Groq metadata quality", () => {
  it("uses visual evidence, removes duplicate tags, and respects marketplace title limits", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          model: "test-model",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: "Red poppy flowers in warm morning light",
                  description: "Red poppy flowers in warm morning light.",
                  keywords: ["Red poppy", "red   poppy", "#Morning light", "Garden"],
                  category: "Nature",
                  uncertainClaimsAvoided: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await generateMetadataWithGroq({
      asset,
      marketplaceName: "Adobe Stock",
      titleMaxLength: 25,
      minKeywords: 3,
      maxKeywords: 3,
      language: "en",
      aiSummary: "Red poppy flowers in a garden, photographed in warm morning light.",
      subjectTags: ["poppy", "flower"],
      styleTags: ["close-up"],
      colorPalette: ["red", "green"],
    });

    expect(result.usedFallback).toBe(false);
    expect(result.data.title.length).toBeLessThanOrEqual(25);
    expect(result.data.keywords).toEqual(["Red poppy", "Morning light", "Garden"]);

    const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      messages: Array<{ content: string }>;
    };
    expect(payload.messages[1].content).toContain("Observed visual summary");
    expect(payload.messages[1].content).toContain("Observed style tags: close-up");
    expect(payload.messages[1].content).toContain("Filename clue (unverified)");
    expect(payload.messages[1].content).toContain("put the strongest subject terms first");
  });

  it("recovers from an unavailable saved text model using one listed for the API key", async () => {
    updateGroqModelPreferences({ textModel: "llama-3.3-70b-versatile" });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: "The model does not exist or you do not have access to it.",
              code: "model_not_found",
            },
          }),
          { status: 404 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "whisper-large-v3" }, { id: "openai/gpt-oss-20b" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            model: "openai/gpt-oss-20b",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "Red poppy in warm morning light",
                    description: "Red poppy in warm morning light.",
                    keywords: Array.from({ length: 48 }, (_, index) => `relevant tag ${index + 1}`),
                    category: "Nature",
                    uncertainClaimsAvoided: [],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const result = await generateMetadataWithGroq({
      asset,
      marketplaceName: "Adobe Stock",
      titleMaxLength: 100,
      minKeywords: 3,
      maxKeywords: 49,
      language: "en",
      aiSummary: "Red poppy flowers in a garden, photographed in warm morning light.",
      subjectTags: ["poppy", "flower"],
    });

    expect(result.usedFallback).toBe(false);
    expect(result.data.keywords).toHaveLength(48);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryPayload = JSON.parse(String(fetchMock.mock.calls[2][1]?.body)) as {
      model: string;
      messages: Array<{ content: string }>;
    };
    expect(retryPayload.model).toBe("openai/gpt-oss-20b");
    expect(retryPayload.messages[1].content).toContain("aim for 64 characters");
    expect(retryPayload.messages[1].content).toContain("return exactly 48 distinct");
    expect(getGroqIntegrationStatus().textModel).toBe("openai/gpt-oss-20b");
  });
});
