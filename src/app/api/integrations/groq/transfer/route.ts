import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import {
  MasterKeyMissingRecoveryError,
  getGroqCredentialsForTransfer,
  getGroqIntegrationStatus,
  importGroqCredentials,
} from "@/lib/security/credentials";
import {
  createCredentialTransferBundle,
  openCredentialTransferBundle,
} from "@/lib/security/credential-transfer";

const TransferRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("export"),
      passphrase: z.string().min(12).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal("import"),
      passphrase: z.string().min(12).max(128),
      mode: z.enum(["merge", "replace"]),
      bundle: z.unknown(),
    })
    .strict(),
]);

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!auth.user) {
    return NextResponse.json(
      { error: "Sign in under Account & Security before transferring API keys." },
      { status: 401 }
    );
  }

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    const parsed = TransferRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid credential transfer request." },
        { status: 400 }
      );
    }

    if (parsed.data.action === "export") {
      const payload = getGroqCredentialsForTransfer();
      const bundle = createCredentialTransferBundle(payload, parsed.data.passphrase);
      return NextResponse.json({ bundle });
    }

    const payload = openCredentialTransferBundle(
      parsed.data.bundle,
      parsed.data.passphrase
    );
    const result = importGroqCredentials({
      apiKeys: payload.apiKeys,
      visionModel: payload.visionModel,
      textModel: payload.textModel,
      mode: parsed.data.mode,
    });

    return NextResponse.json({
      added: result.added,
      imported: payload.apiKeys.length,
      mode: parsed.data.mode,
      status: result.status,
    });
  } catch (error) {
    if (error instanceof MasterKeyMissingRecoveryError) {
      return NextResponse.json(
        { error: error.message, errorCategory: "master_key_recovery_required" },
        { status: 409 }
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "The selected file is not a valid StockMind credential backup." },
        { status: 400 }
      );
    }
    const message = error instanceof Error ? error.message : "Credential transfer failed.";
    const clientError =
      message.includes("backup") ||
      message.includes("passphrase") ||
      message.includes("There are no saved");
    return NextResponse.json(
      { error: message },
      { status: clientError ? 400 : 500 }
    );
  }
}
