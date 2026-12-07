import crypto from "node:crypto";
import { z } from "zod";

const TRANSFER_AAD = Buffer.from("stockmind-credential-backup:v1", "utf8");

const TransferPayloadSchema = z
  .object({
    version: z.literal(1),
    provider: z.literal("groq"),
    exportedAt: z.string().datetime(),
    apiKeys: z
      .array(z.string().trim().min(10).max(300))
      .min(1)
      .max(100)
      .refine((keys) => new Set(keys).size === keys.length),
    visionModel: z.string().trim().min(1).max(300).optional(),
    textModel: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

const TransferBundleSchema = z
  .object({
    format: z.literal("stockmind-credential-backup"),
    version: z.literal(1),
    kdf: z.literal("scrypt"),
    cipher: z.literal("AES-256-GCM"),
    salt: z.string().min(40).max(64),
    iv: z.string().min(16).max(24),
    authTag: z.string().min(20).max(24),
    ciphertext: z.string().min(1).max(64_000),
  })
  .strict();

export type CredentialTransferPayload = z.infer<typeof TransferPayloadSchema>;
export type CredentialTransferBundle = z.infer<typeof TransferBundleSchema>;

function assertPassphrase(passphrase: string): void {
  if (passphrase.length < 12 || passphrase.length > 128) {
    throw new Error("Use a backup passphrase between 12 and 128 characters.");
  }
}

function decodeBase64(value: string, expectedBytes: number, label: string): Buffer {
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== expectedBytes || decoded.toString("base64") !== value) {
    throw new Error(`The credential backup has an invalid ${label}.`);
  }
  return decoded;
}

export function createCredentialTransferBundle(
  payload: CredentialTransferPayload,
  passphrase: string
): CredentialTransferBundle {
  assertPassphrase(passphrase);
  const validatedPayload = TransferPayloadSchema.parse(payload);
  const salt = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const encryptionKey = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(TRANSFER_AAD);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(validatedPayload), "utf8"),
    cipher.final(),
  ]);

  return {
    format: "stockmind-credential-backup",
    version: 1,
    kdf: "scrypt",
    cipher: "AES-256-GCM",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export function openCredentialTransferBundle(
  input: unknown,
  passphrase: string
): CredentialTransferPayload {
  assertPassphrase(passphrase);
  const bundle = TransferBundleSchema.parse(input);
  const salt = decodeBase64(bundle.salt, 32, "salt");
  const iv = decodeBase64(bundle.iv, 12, "initialization vector");
  const authTag = decodeBase64(bundle.authTag, 16, "authentication tag");
  const ciphertext = Buffer.from(bundle.ciphertext, "base64");
  if (!ciphertext.length || ciphertext.toString("base64") !== bundle.ciphertext) {
    throw new Error("The credential backup has invalid encrypted data.");
  }

  try {
    const encryptionKey = crypto.scryptSync(passphrase, salt, 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, iv);
    decipher.setAAD(TRANSFER_AAD);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    return TransferPayloadSchema.parse(JSON.parse(plaintext));
  } catch {
    throw new Error("The backup passphrase is incorrect or the file is corrupted.");
  }
}
