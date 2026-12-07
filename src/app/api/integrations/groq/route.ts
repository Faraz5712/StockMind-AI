import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { testGroqConnection } from "@/lib/ai/groq-provider";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  addEncryptedGroqKey,
  deleteGroqApiKey,
  MasterKeyMissingRecoveryError,
  deleteSavedGroqKey,
  getGroqIntegrationStatus,
  saveEncryptedGroqKey,
  updateGroqModelPreferences,
} from "@/lib/security/credentials";

const SaveKeySchema = z.object({
  apiKey: z.string().trim().min(10, "API key appears too short.").max(300),
  action: z.enum(["add", "replace"]).default("replace"),
  visionModel: z.string().trim().min(1).optional(),
  textModel: z.string().trim().min(1).optional(),
});

const UpdateModelsSchema = z.object({
  visionModel: z.string().trim().min(1).optional(),
  textModel: z.string().trim().min(1).optional(),
});

export async function GET() {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    return NextResponse.json(getGroqIntegrationStatus());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load Groq status." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const body = await req.json();
    const parsed = SaveKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid API key payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    // Mandatory server-side validation against Groq before saving
    const testRes = await testGroqConnection(parsed.data.apiKey, false);
    if (!testRes.ok) {
      return NextResponse.json(
        {
          error: testRes.message,
          errorCategory: testRes.errorCategory,
          testedAt: testRes.testedAt,
        },
        { status: testRes.errorCategory === "auth_invalid" ? 401 : 400 }
      );
    }

    const status =
      parsed.data.action === "add"
        ? addEncryptedGroqKey({
            apiKey: parsed.data.apiKey,
            visionModel: parsed.data.visionModel,
            textModel: parsed.data.textModel,
            testResult: {
              status: "connected",
              errorCategory: null,
              message: testRes.message,
              testedAt: testRes.testedAt,
              availableModels: testRes.availableModels,
            },
          })
        : saveEncryptedGroqKey({
            apiKey: parsed.data.apiKey,
            visionModel: parsed.data.visionModel,
            textModel: parsed.data.textModel,
            testResult: {
              status: "connected",
              errorCategory: null,
              message: testRes.message,
              testedAt: testRes.testedAt,
              availableModels: testRes.availableModels,
            },
          });

    return NextResponse.json({ status, testResult: testRes }, { status: 201 });
  } catch (err) {
    if (err instanceof MasterKeyMissingRecoveryError) {
      return NextResponse.json(
        { error: err.message, errorCategory: "master_key_recovery_required" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save API key." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const body = await req.json();
    const parsed = UpdateModelsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid model settings." }, { status: 400 });
    }
    const status = updateGroqModelPreferences(parsed.data);
    return NextResponse.json({ status });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update models." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const keyId = new URL(req.url).searchParams.get("keyId");
    const status = keyId ? deleteGroqApiKey(keyId) : deleteSavedGroqKey();
    return NextResponse.json({ status });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete saved key." },
      { status: 500 }
    );
  }
}
