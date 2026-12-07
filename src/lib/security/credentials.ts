import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, logAuditEvent } from "../db";
import { getStorageRoot } from "../storage";
import type { CredentialTransferPayload } from "./credential-transfer";

export type CredentialSource = "saved_encrypted" | "env_fallback" | "none";

export interface GroqIntegrationStatus {
  provider: "groq";
  configured: boolean;
  activeSource: CredentialSource;
  hasSavedKey: boolean;
  apiKeys: Array<{ id: string; maskedKey: string; createdAt: string }>;
  hasEnvKey: boolean;
  encryptionKeyConfigured: boolean;
  masterKeyRecoveryRequired: boolean;
  maskedKey: string | null;
  visionModel: string;
  textModel: string;
  lastTestStatus: "connected" | "failed" | null;
  lastTestErrorCategory: string | null;
  lastTestMessage: string | null;
  lastTestedAt: string | null;
  availableModels: string[];
}

export class MasterKeyMissingRecoveryError extends Error {
  constructor() {
    super(
      "Encrypted credentials exist in the database, but the server master key is missing. Restore the private .master.key file (or APP_ENCRYPTION_KEY), or delete the saved key to reconfigure."
    );
    this.name = "MasterKeyMissingRecoveryError";
  }
}

export function getMasterKeyFilePath(): string {
  if (process.env.STOCKMIND_MASTER_KEY_PATH?.trim()) {
    return process.env.STOCKMIND_MASTER_KEY_PATH.trim();
  }
  return path.join(getStorageRoot(), ".master.key");
}

function hasAnyEncryptedCredentialsInDb(): boolean {
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM integration_configs WHERE encrypted_key IS NOT NULL`
      )
      .get() as { cnt: number };
    return Number(row.cnt) > 0;
  } catch {
    return false;
  }
}

function parseMasterKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const b64 = Buffer.from(trimmed, "base64");
  if (b64.length === 32) {
    return b64;
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

/**
 * Resolves the 256-bit master encryption key:
 * 1. Explicit APP_ENCRYPTION_KEY env var (if set and >= 16 chars)
 * 2. Persistent private .master.key file in server storage
 * 3. Automatic atomic generation on first use (unless encrypted DB rows already exist without a key)
 */
function getOrInitializeMasterKeyBuffer(allowAutoCreate: boolean): Buffer {
  const envRaw = process.env.APP_ENCRYPTION_KEY?.trim();
  if (envRaw && envRaw.length >= 16) {
    return parseMasterKeyMaterial(envRaw);
  }

  const keyPath = getMasterKeyFilePath();
  if (fs.existsSync(keyPath)) {
    const existingHex = fs.readFileSync(keyPath, "utf8").trim();
    if (!/^[0-9a-fA-F]{64}$/.test(existingHex)) {
      throw new Error("Server .master.key file is corrupted or invalid.");
    }
    return Buffer.from(existingHex, "hex");
  }

  // Recovery guard: never silently overwrite or replace a missing master key if encrypted data exists
  if (hasAnyEncryptedCredentialsInDb()) {
    throw new MasterKeyMissingRecoveryError();
  }

  if (!allowAutoCreate) {
    throw new MasterKeyMissingRecoveryError();
  }

  // Atomically generate and persist a cryptographically secure 256-bit key
  const dir = path.dirname(keyPath);
  fs.mkdirSync(dir, { recursive: true });
  const generatedHex = crypto.randomBytes(32).toString("hex");

  try {
    fs.writeFileSync(keyPath, generatedHex, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    return Buffer.from(generatedHex, "hex");
  } catch (err) {
    // Handle concurrent first-run creation safely
    if ((err as NodeJS.ErrnoException).code === "EEXIST" && fs.existsSync(keyPath)) {
      const existingHex = fs.readFileSync(keyPath, "utf8").trim();
      return Buffer.from(existingHex, "hex");
    }
    throw err;
  }
}

export function isMasterEncryptionKeyConfigured(): boolean {
  const envRaw = process.env.APP_ENCRYPTION_KEY?.trim();
  if (envRaw && envRaw.length >= 16) return true;
  if (fs.existsSync(getMasterKeyFilePath())) return true;
  // Auto-setup is available as long as we aren't in a missing-key recovery state
  return !hasAnyEncryptedCredentialsInDb();
}

export function encryptSecret(plaintext: string): {
  encryptedKey: string;
  iv: string;
  authTag: string;
} {
  const key = getOrInitializeMasterKeyBuffer(true);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedKey: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

export function decryptSecret(encryptedKey: string, iv: string, authTag: string): string {
  const key = getOrInitializeMasterKeyBuffer(false);
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(authTag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedKey, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) {
    return `••••${trimmed.slice(-2)}`;
  }
  const prefix = trimmed.startsWith("gsk_") ? "gsk_" : trimmed.slice(0, 3);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••••${suffix}`;
}

interface IntegrationRow {
  id: string;
  provider: string;
  encrypted_key: string | null;
  iv: string | null;
  auth_tag: string | null;
  masked_key: string | null;
  vision_model: string | null;
  text_model: string | null;
  last_test_status: string | null;
  last_test_error_category: string | null;
  last_test_message: string | null;
  last_tested_at: string | null;
  available_models_json: string;
  created_at: string;
  updated_at: string;
}

interface GroqApiKeyRow {
  id: string;
  encrypted_key: string;
  iv: string;
  auth_tag: string;
  masked_key: string;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

function getGroqRow(): IntegrationRow | undefined {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM integration_configs WHERE provider = 'groq'`)
    .get() as IntegrationRow | undefined;
}

function getGroqApiKeyRows(): GroqApiKeyRow[] {
  const rows = getDb()
    .prepare(
      `SELECT id, encrypted_key, iv, auth_tag, masked_key, last_used_at, created_at, updated_at
       FROM groq_api_keys
       ORDER BY created_at ASC, id ASC`
    )
    .all() as Record<string, unknown>[];

  return rows.map((row) => {
    if (
      typeof row.id !== "string" ||
      typeof row.encrypted_key !== "string" ||
      typeof row.iv !== "string" ||
      typeof row.auth_tag !== "string" ||
      typeof row.masked_key !== "string" ||
      (row.last_used_at !== null && typeof row.last_used_at !== "string") ||
      typeof row.created_at !== "string" ||
      typeof row.updated_at !== "string"
    ) {
      throw new Error("A saved Groq API key record is invalid.");
    }

    return {
      id: row.id,
      encrypted_key: row.encrypted_key,
      iv: row.iv,
      auth_tag: row.auth_tag,
      masked_key: row.masked_key,
      last_used_at: row.last_used_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  });
}

/**
 * Resolves the active Groq API key using strict priority:
 * 1. User-saved AES-256-GCM encrypted key
 * 2. Server GROQ_API_KEY environment variable fallback
 * 3. None
 */
export function resolveGroqCredential(): {
  apiKey: string | null;
  source: CredentialSource;
  visionModel: string;
  textModel: string;
  decryptionError?: string;
} {
  const defaultVision =
    process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";
  const defaultText = process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-120b";
  const envKey = process.env.GROQ_API_KEY?.trim() || null;

  const row = getGroqRow();
  const visionModel = row?.vision_model || defaultVision;
  const textModel = row?.text_model || defaultText;

  if (row?.encrypted_key && row.iv && row.auth_tag) {
    try {
      const apiKey = decryptSecret(row.encrypted_key, row.iv, row.auth_tag);
      return { apiKey, source: "saved_encrypted", visionModel, textModel };
    } catch (err) {
      const errMsg =
        err instanceof MasterKeyMissingRecoveryError
          ? err.message
          : "Saved key could not be decrypted with the current server master key.";
      if (envKey) {
        return {
          apiKey: envKey,
          source: "env_fallback",
          visionModel,
          textModel,
          decryptionError: errMsg,
        };
      }
      return {
        apiKey: null,
        source: "none",
        visionModel,
        textModel,
        decryptionError: errMsg,
      };
    }
  }

  if (envKey) {
    return { apiKey: envKey, source: "env_fallback", visionModel, textModel };
  }

  return { apiKey: null, source: "none", visionModel, textModel };
}

export function resolveNextGroqCredential(): {
  apiKey: string | null;
  source: CredentialSource;
  visionModel: string;
  textModel: string;
  decryptionError?: string;
} {
  const row = getGroqRow();
  const visionModel =
    row?.vision_model || process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";
  const textModel =
    row?.text_model || process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-120b";
  const envKey = process.env.GROQ_API_KEY?.trim() || null;
  const db = getDb();
  let selected: GroqApiKeyRow | undefined;

  db.exec("BEGIN IMMEDIATE");
  try {
    selected = db
      .prepare(
        `SELECT id, encrypted_key, iv, auth_tag, masked_key, last_used_at, created_at, updated_at
         FROM groq_api_keys
         ORDER BY COALESCE(last_used_at, '') ASC, created_at ASC, id ASC
         LIMIT 1`
      )
      .get() as GroqApiKeyRow | undefined;

    if (selected) {
      const latestUsage = db
        .prepare(`SELECT MAX(last_used_at) AS last_used_at FROM groq_api_keys`)
        .get() as Record<string, unknown> | undefined;
      const lastUsedAt =
        typeof latestUsage?.last_used_at === "string"
          ? new Date(Math.max(Date.now(), Date.parse(latestUsage.last_used_at) + 1)).toISOString()
          : new Date().toISOString();
      const updatedAt = new Date().toISOString();
      db.prepare(`UPDATE groq_api_keys SET last_used_at = ?, updated_at = ? WHERE id = ?`).run(
        lastUsedAt,
        updatedAt,
        selected.id
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  if (selected) {
    try {
      return {
        apiKey: decryptSecret(selected.encrypted_key, selected.iv, selected.auth_tag),
        source: "saved_encrypted",
        visionModel,
        textModel,
      };
    } catch (err) {
      const decryptionError =
        err instanceof MasterKeyMissingRecoveryError
          ? err.message
          : "Saved key could not be decrypted with the current server master key.";
      if (envKey) {
        return { apiKey: envKey, source: "env_fallback", visionModel, textModel, decryptionError };
      }
      return { apiKey: null, source: "none", visionModel, textModel, decryptionError };
    }
  }

  return envKey
    ? { apiKey: envKey, source: "env_fallback", visionModel, textModel }
    : { apiKey: null, source: "none", visionModel, textModel };
}

export function getGroqIntegrationStatus(): GroqIntegrationStatus {
  const row = getGroqRow();
  const envKey = process.env.GROQ_API_KEY?.trim() || null;
  const apiKeys = getGroqApiKeyRows();
  const hasSavedKey = apiKeys.length > 0;
  const hasEnvKey = Boolean(envKey);

  let masterKeyRecoveryRequired = false;
  if (hasSavedKey) {
    try {
      getOrInitializeMasterKeyBuffer(false);
    } catch {
      masterKeyRecoveryRequired = true;
    }
  }

  let activeSource: CredentialSource = "none";
  let maskedKey: string | null = null;

  if (hasSavedKey && !masterKeyRecoveryRequired) {
    activeSource = "saved_encrypted";
    maskedKey = row?.masked_key || apiKeys[0]?.masked_key || "••••••••";
  } else if (hasEnvKey && envKey) {
    activeSource = "env_fallback";
    maskedKey = maskApiKey(envKey);
  }

  return {
    provider: "groq",
    configured: activeSource !== "none",
    activeSource,
    hasSavedKey,
    apiKeys: apiKeys.map((key) => ({
      id: key.id,
      maskedKey: key.masked_key,
      createdAt: key.created_at,
    })),
    hasEnvKey,
    encryptionKeyConfigured: !masterKeyRecoveryRequired,
    masterKeyRecoveryRequired,
    maskedKey,
    visionModel:
      row?.vision_model ||
      process.env.GROQ_VISION_MODEL ||
      "meta-llama/llama-4-scout-17b-16e-instruct",
    textModel:
      row?.text_model || process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-120b",
    lastTestStatus:
      row?.last_test_status === "connected" || row?.last_test_status === "failed"
        ? row.last_test_status
        : null,
    lastTestErrorCategory: row?.last_test_error_category ?? null,
    lastTestMessage: row?.last_test_message ?? null,
    lastTestedAt: row?.last_tested_at ?? null,
    availableModels: JSON.parse(row?.available_models_json || "[]") as string[],
  };
}

export function saveEncryptedGroqKey(params: {
  apiKey: string;
  visionModel?: string;
  textModel?: string;
  testResult?: {
    status: "connected" | "failed";
    errorCategory: string | null;
    message: string;
    testedAt: string;
    availableModels: string[];
  };
}): GroqIntegrationStatus {
  const encrypted = encryptSecret(params.apiKey.trim());
  const masked = maskApiKey(params.apiKey);
  const db = getDb();
  const now = new Date().toISOString();
  const existing = getGroqRow();
  const integrationId = existing?.id || crypto.randomUUID();

  db.prepare(
    `INSERT INTO integration_configs (
      id, provider, encrypted_key, iv, auth_tag, masked_key,
      vision_model, text_model, last_test_status, last_test_error_category,
      last_test_message, last_tested_at, available_models_json, created_at, updated_at
    ) VALUES (?, 'groq', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET
      id = excluded.id,
      encrypted_key = excluded.encrypted_key,
      iv = excluded.iv,
      auth_tag = excluded.auth_tag,
      masked_key = excluded.masked_key,
      vision_model = COALESCE(excluded.vision_model, integration_configs.vision_model),
      text_model = COALESCE(excluded.text_model, integration_configs.text_model),
      last_test_status = COALESCE(excluded.last_test_status, integration_configs.last_test_status),
      last_test_error_category = excluded.last_test_error_category,
      last_test_message = COALESCE(excluded.last_test_message, integration_configs.last_test_message),
      last_tested_at = COALESCE(excluded.last_tested_at, integration_configs.last_tested_at),
      available_models_json = COALESCE(excluded.available_models_json, integration_configs.available_models_json),
      updated_at = excluded.updated_at`
  ).run(
    integrationId,
    encrypted.encryptedKey,
    encrypted.iv,
    encrypted.authTag,
    masked,
    params.visionModel ?? existing?.vision_model ?? null,
    params.textModel ?? existing?.text_model ?? null,
    params.testResult?.status ?? null,
    params.testResult?.errorCategory ?? null,
    params.testResult?.message ?? null,
    params.testResult?.testedAt ?? null,
    JSON.stringify(params.testResult?.availableModels ?? []),
    existing?.created_at ?? now,
    now
  );

  db.prepare(
    `INSERT INTO groq_api_keys (
      id, encrypted_key, iv, auth_tag, masked_key, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      encrypted_key = excluded.encrypted_key,
      iv = excluded.iv,
      auth_tag = excluded.auth_tag,
      masked_key = excluded.masked_key,
      updated_at = excluded.updated_at`
  ).run(
    integrationId,
    encrypted.encryptedKey,
    encrypted.iv,
    encrypted.authTag,
    masked,
    existing?.created_at ?? now,
    now
  );

  logAuditEvent(
    existing?.encrypted_key ? "groq_key_replaced" : "groq_key_saved",
    "integration",
    "groq",
    { maskedKey: masked }
  );

  return getGroqIntegrationStatus();
}

export function addEncryptedGroqKey(params: {
  apiKey: string;
  visionModel?: string;
  textModel?: string;
  testResult?: {
    status: "connected" | "failed";
    errorCategory: string | null;
    message: string;
    testedAt: string;
    availableModels: string[];
  };
}): GroqIntegrationStatus {
  const existingKeys = getGroqApiKeyRows();
  if (existingKeys.length === 0) {
    return saveEncryptedGroqKey(params);
  }

  const encrypted = encryptSecret(params.apiKey.trim());
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO groq_api_keys (
        id, encrypted_key, iv, auth_tag, masked_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      encrypted.encryptedKey,
      encrypted.iv,
      encrypted.authTag,
      maskApiKey(params.apiKey),
      now,
      now
    );
  if (params.visionModel || params.textModel) {
    updateGroqModelPreferences({
      visionModel: params.visionModel,
      textModel: params.textModel,
    });
  }
  if (params.testResult) recordGroqTestResult(params.testResult);
  logAuditEvent("groq_key_added", "integration", id, { maskedKey: maskApiKey(params.apiKey) });
  return getGroqIntegrationStatus();
}

export function getGroqCredentialsForTransfer(): CredentialTransferPayload {
  const apiKeys = [
    ...new Set(
      getGroqApiKeyRows().map((row) =>
        decryptSecret(row.encrypted_key, row.iv, row.auth_tag)
      )
    ),
  ];
  if (!apiKeys.length) {
    throw new Error("There are no saved Groq API keys to export.");
  }

  const integration = getGroqRow();
  return {
    version: 1,
    provider: "groq",
    exportedAt: new Date().toISOString(),
    apiKeys,
    ...(integration?.vision_model ? { visionModel: integration.vision_model } : {}),
    ...(integration?.text_model ? { textModel: integration.text_model } : {}),
  };
}

export function importGroqCredentials(params: {
  apiKeys: string[];
  visionModel?: string;
  textModel?: string;
  mode: "merge" | "replace";
}): { added: number; status: GroqIntegrationStatus } {
  const incomingKeys = [...new Set(params.apiKeys.map((key) => key.trim()))];
  if (!incomingKeys.length || incomingKeys.some((key) => !key)) {
    throw new Error("The backup does not contain valid API keys.");
  }

  const db = getDb();
  const existingIntegration = getGroqRow();
  const existingRows = getGroqApiKeyRows();
  const existingKeys =
    params.mode === "merge"
      ? existingRows.map((row) => ({
          row,
          apiKey: decryptSecret(row.encrypted_key, row.iv, row.auth_tag),
        }))
      : [];
  const knownKeys = new Set(existingKeys.map(({ apiKey }) => apiKey));
  const keysToAdd =
    params.mode === "replace"
      ? incomingKeys
      : incomingKeys.filter((apiKey) => !knownKeys.has(apiKey));
  const now = new Date().toISOString();
  const newRows = keysToAdd.map((apiKey) => {
    const encrypted = encryptSecret(apiKey);
    return {
      id: crypto.randomUUID(),
      encrypted_key: encrypted.encryptedKey,
      iv: encrypted.iv,
      auth_tag: encrypted.authTag,
      masked_key: maskApiKey(apiKey),
      last_used_at: null,
      created_at: now,
      updated_at: now,
    };
  });

  const legacyPrimary =
    existingIntegration?.encrypted_key &&
    existingIntegration.iv &&
    existingIntegration.auth_tag &&
    existingIntegration.masked_key
      ? {
          id: existingIntegration.id,
          encrypted_key: existingIntegration.encrypted_key,
          iv: existingIntegration.iv,
          auth_tag: existingIntegration.auth_tag,
          masked_key: existingIntegration.masked_key,
        }
      : undefined;
  const primaryKey =
    params.mode === "replace"
      ? newRows[0]
      : legacyPrimary ||
        existingRows[0] ||
        newRows[0];

  if (!primaryKey) {
    throw new Error("No saved Groq API key is available to import.");
  }

  const keysChanged = params.mode === "replace" || newRows.length > 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (params.mode === "replace") {
      db.prepare(`DELETE FROM groq_api_keys`).run();
    }

    const insertKey = db.prepare(
      `INSERT INTO groq_api_keys (
        id, encrypted_key, iv, auth_tag, masked_key, last_used_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const row of newRows) {
      insertKey.run(
        row.id,
        row.encrypted_key,
        row.iv,
        row.auth_tag,
        row.masked_key,
        row.last_used_at,
        row.created_at,
        row.updated_at
      );
    }

    db.prepare(
      `INSERT INTO integration_configs (
        id, provider, encrypted_key, iv, auth_tag, masked_key,
        vision_model, text_model, last_test_status, last_test_error_category,
        last_test_message, last_tested_at, available_models_json, created_at, updated_at
      ) VALUES (?, 'groq', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider) DO UPDATE SET
        id = excluded.id,
        encrypted_key = excluded.encrypted_key,
        iv = excluded.iv,
        auth_tag = excluded.auth_tag,
        masked_key = excluded.masked_key,
        vision_model = COALESCE(excluded.vision_model, integration_configs.vision_model),
        text_model = COALESCE(excluded.text_model, integration_configs.text_model),
        last_test_status = excluded.last_test_status,
        last_test_error_category = excluded.last_test_error_category,
        last_test_message = excluded.last_test_message,
        last_tested_at = excluded.last_tested_at,
        available_models_json = excluded.available_models_json,
        updated_at = excluded.updated_at`
    ).run(
      primaryKey.id,
      primaryKey.encrypted_key,
      primaryKey.iv,
      primaryKey.auth_tag,
      primaryKey.masked_key,
      params.visionModel ?? null,
      params.textModel ?? null,
      keysChanged ? null : existingIntegration?.last_test_status ?? null,
      keysChanged ? null : existingIntegration?.last_test_error_category ?? null,
      keysChanged ? null : existingIntegration?.last_test_message ?? null,
      keysChanged ? null : existingIntegration?.last_tested_at ?? null,
      keysChanged
        ? "[]"
        : existingIntegration?.available_models_json ?? "[]",
      existingIntegration?.created_at ?? now,
      now
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  logAuditEvent("groq_keys_imported", "integration", "groq", {
    mode: params.mode,
    added: newRows.length,
  });

  return { added: newRows.length, status: getGroqIntegrationStatus() };
}

export function deleteGroqApiKey(id: string): GroqIntegrationStatus {
  const db = getDb();
  let removed = false;
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare(`SELECT id FROM groq_api_keys WHERE id = ?`)
      .get(id) as { id: string } | undefined;
    if (!row) {
      db.exec("COMMIT");
      return getGroqIntegrationStatus();
    }

    removed = true;
    const primary = getGroqRow();
    db.prepare(`DELETE FROM groq_api_keys WHERE id = ?`).run(id);
    if (primary?.id === id) {
      const replacement = getGroqApiKeyRows()[0];
      if (replacement) {
        db.prepare(
          `UPDATE integration_configs
           SET id = ?, encrypted_key = ?, iv = ?, auth_tag = ?, masked_key = ?, updated_at = ?
           WHERE provider = 'groq'`
        ).run(
          replacement.id,
          replacement.encrypted_key,
          replacement.iv,
          replacement.auth_tag,
          replacement.masked_key,
          new Date().toISOString()
        );
      } else {
        db.prepare(
          `UPDATE integration_configs
           SET encrypted_key = NULL, iv = NULL, auth_tag = NULL, masked_key = NULL,
               last_test_status = NULL, last_test_error_category = NULL,
               last_test_message = NULL, last_tested_at = NULL, updated_at = ?
           WHERE provider = 'groq'`
        ).run(new Date().toISOString());
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  if (!removed) return getGroqIntegrationStatus();
  logAuditEvent("groq_key_deleted", "integration", id, {});
  return getGroqIntegrationStatus();
}

export function recordGroqTestResult(result: {
  status: "connected" | "failed";
  errorCategory: string | null;
  message: string;
  testedAt: string;
  availableModels: string[];
}): void {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = getGroqRow();

  db.prepare(
    `INSERT INTO integration_configs (
      id, provider, last_test_status, last_test_error_category,
      last_test_message, last_tested_at, available_models_json, created_at, updated_at
    ) VALUES (?, 'groq', ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET
      last_test_status = excluded.last_test_status,
      last_test_error_category = excluded.last_test_error_category,
      last_test_message = excluded.last_test_message,
      last_tested_at = excluded.last_tested_at,
      available_models_json = excluded.available_models_json,
      updated_at = excluded.updated_at`
  ).run(
    existing?.id || crypto.randomUUID(),
    result.status,
    result.errorCategory,
    result.message,
    result.testedAt,
    JSON.stringify(result.availableModels),
    now,
    now
  );
}

export function updateGroqModelPreferences(params: {
  visionModel?: string;
  textModel?: string;
}): GroqIntegrationStatus {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = getGroqRow();

  db.prepare(
    `INSERT INTO integration_configs (
      id, provider, vision_model, text_model, created_at, updated_at
    ) VALUES (?, 'groq', ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET
      vision_model = COALESCE(excluded.vision_model, integration_configs.vision_model),
      text_model = COALESCE(excluded.text_model, integration_configs.text_model),
      updated_at = excluded.updated_at`
  ).run(
    existing?.id || crypto.randomUUID(),
    params.visionModel ?? null,
    params.textModel ?? null,
    now,
    now
  );

  logAuditEvent("groq_models_updated", "integration", "groq", {
    visionModel: params.visionModel,
    textModel: params.textModel,
  });

  return getGroqIntegrationStatus();
}

export function deleteSavedGroqKey(): GroqIntegrationStatus {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = getGroqRow();
  const hadKeys = Boolean(existing?.encrypted_key || getGroqApiKeyRows().length);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`DELETE FROM groq_api_keys`).run();
    if (existing) {
      db.prepare(
        `UPDATE integration_configs
         SET encrypted_key = NULL, iv = NULL, auth_tag = NULL, masked_key = NULL,
             last_test_status = NULL, last_test_error_category = NULL,
             last_test_message = NULL, last_tested_at = NULL, updated_at = ?
         WHERE provider = 'groq'`
      ).run(now);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  if (hadKeys) {
    logAuditEvent("groq_key_deleted", "integration", "groq", {});
  }

  return getGroqIntegrationStatus();
}
