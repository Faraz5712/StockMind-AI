import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDbForTests, getDb } from "@/lib/db";
import {
  MasterKeyMissingRecoveryError,
  decryptSecret,
  addEncryptedGroqKey,
  deleteGroqApiKey,
  deleteSavedGroqKey,
  encryptSecret,
  getGroqCredentialsForTransfer,
  getGroqIntegrationStatus,
  getMasterKeyFilePath,
  importGroqCredentials,
  maskApiKey,
  resolveGroqCredential,
  resolveNextGroqCredential,
  saveEncryptedGroqKey,
  updateGroqModelPreferences,
} from "@/lib/security/credentials";
import {
  createCredentialTransferBundle,
  openCredentialTransferBundle,
} from "@/lib/security/credential-transfer";
import { testGroqConnection } from "@/lib/ai/groq-provider";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stockmind-cred-test-"));

beforeEach(() => {
  closeDbForTests();
  const runDir = path.join(tmpRoot, `run-${Date.now()}-${Math.random()}`);
  fs.mkdirSync(runDir, { recursive: true });
  process.env.STOCKMIND_DB_PATH = path.join(runDir, "stockmind.db");
  process.env.STOCKMIND_STORAGE_DIR = runDir;
  process.env.STOCKMIND_MASTER_KEY_PATH = path.join(runDir, ".master.key");
  delete process.env.APP_ENCRYPTION_KEY;
  delete process.env.GROQ_API_KEY;
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("Automatic 256-bit Master Key & AES-256-GCM Encryption", () => {
  it("automatically generates a persistent 256-bit .master.key on first encryption and never overwrites it", () => {
    const keyPath = getMasterKeyFilePath();
    expect(fs.existsSync(keyPath)).toBe(false);

    const secret = "gsk_auto_init_secret_value_123456";
    const enc = encryptSecret(secret);

    expect(fs.existsSync(keyPath)).toBe(true);
    const firstKeyContent = fs.readFileSync(keyPath, "utf8");
    expect(firstKeyContent).toMatch(/^[0-9a-f]{64}$/);
    expect(enc.encryptedKey).not.toContain(secret);
    expect(decryptSecret(enc.encryptedKey, enc.iv, enc.authTag)).toBe(secret);

    // Second encryption must reuse the exact same master key
    encryptSecret("gsk_another_secret_654321");
    expect(fs.readFileSync(keyPath, "utf8")).toBe(firstKeyContent);

    // Tamper with authTag -> must throw
    const badTag = Buffer.from(enc.authTag, "base64");
    badTag[0] ^= 0xff;
    expect(() =>
      decryptSecret(enc.encryptedKey, enc.iv, badTag.toString("base64"))
    ).toThrow();
  });

  it("masks API keys without exposing full secret", () => {
    const masked = maskApiKey("gsk_abcdef1234567890wxyz");
    expect(masked).toBe("gsk_••••••••wxyz");
    expect(masked).not.toContain("abcdef");
  });
});

describe("Persistence Across Restarts, Recovery Guard & Priority Fallback", () => {
  it("persists encrypted key across simulated application restarts and preserves model preferences on replace", () => {
    updateGroqModelPreferences({
      visionModel: "custom-vision-model",
      textModel: "custom-text-model",
    });

    saveEncryptedGroqKey({ apiKey: "gsk_persisted_key_1111" });

    // Simulate full server/DB restart
    closeDbForTests();
    const resolvedAfterRestart = resolveGroqCredential();
    expect(resolvedAfterRestart.source).toBe("saved_encrypted");
    expect(resolvedAfterRestart.apiKey).toBe("gsk_persisted_key_1111");
    expect(resolvedAfterRestart.visionModel).toBe("custom-vision-model");
    expect(resolvedAfterRestart.textModel).toBe("custom-text-model");

    // Replace key -> preserves model preferences
    saveEncryptedGroqKey({ apiKey: "gsk_replaced_key_2222" });
    const afterReplace = resolveGroqCredential();
    expect(afterReplace.apiKey).toBe("gsk_replaced_key_2222");
    expect(afterReplace.visionModel).toBe("custom-vision-model");
  });

  it("triggers recovery mode instead of regenerating master key if .master.key is missing while encrypted DB rows exist", () => {
    saveEncryptedGroqKey({ apiKey: "gsk_protected_key_9999" });
    const keyPath = getMasterKeyFilePath();
    expect(fs.existsSync(keyPath)).toBe(true);

    // Simulate missing master key file
    fs.unlinkSync(keyPath);

    const status = getGroqIntegrationStatus();
    expect(status.masterKeyRecoveryRequired).toBe(true);
    expect(status.hasSavedKey).toBe(true);
    expect(status.configured).toBe(false);
    // Must NOT regenerate .master.key
    expect(fs.existsSync(keyPath)).toBe(false);

    expect(() => encryptSecret("gsk_should_not_overwrite")).toThrow(
      MasterKeyMissingRecoveryError
    );
    expect(fs.existsSync(keyPath)).toBe(false);

    // Encrypted row is preserved until user explicitly deletes
    const db = getDb();
    const row = db
      .prepare(`SELECT encrypted_key FROM integration_configs WHERE provider = 'groq'`)
      .get() as { encrypted_key: string | null };
    expect(row.encrypted_key).not.toBeNull();
  });

  it("resolves priority: saved_encrypted > env_fallback > none, and falls back on delete", () => {
    expect(resolveGroqCredential().source).toBe("none");

    process.env.GROQ_API_KEY = "gsk_env_fallback_key_1111";
    expect(resolveGroqCredential().source).toBe("env_fallback");
    expect(resolveGroqCredential().apiKey).toBe("gsk_env_fallback_key_1111");

    saveEncryptedGroqKey({ apiKey: "gsk_user_saved_key_2222" });
    expect(resolveGroqCredential().source).toBe("saved_encrypted");
    expect(resolveGroqCredential().apiKey).toBe("gsk_user_saved_key_2222");

    const afterDelete = deleteSavedGroqKey();
    expect(afterDelete.hasSavedKey).toBe(false);
    expect(afterDelete.activeSource).toBe("env_fallback");
    expect(resolveGroqCredential().apiKey).toBe("gsk_env_fallback_key_1111");
  });
});

describe("Multiple Groq API keys", () => {
  it("round-robins requests across separately encrypted keys and allows removing one key", () => {
    saveEncryptedGroqKey({ apiKey: "gsk_pool_key_111111" });
    addEncryptedGroqKey({ apiKey: "gsk_pool_key_222222" });
    addEncryptedGroqKey({ apiKey: "gsk_pool_key_333333" });

    const status = getGroqIntegrationStatus();
    expect(status.apiKeys).toHaveLength(3);

    const firstCycle = [
      resolveNextGroqCredential().apiKey,
      resolveNextGroqCredential().apiKey,
      resolveNextGroqCredential().apiKey,
    ];
    expect(new Set(firstCycle)).toEqual(
      new Set(["gsk_pool_key_111111", "gsk_pool_key_222222", "gsk_pool_key_333333"])
    );
    expect(resolveNextGroqCredential().apiKey).toBe(firstCycle[0]);

    deleteGroqApiKey(status.apiKeys[0].id);
    expect(getGroqIntegrationStatus().apiKeys).toHaveLength(2);
    closeDbForTests();
    expect(getGroqIntegrationStatus().apiKeys).toHaveLength(2);
  });
});

describe("Password-protected API key transfer", () => {
  it("encrypts every unique saved Groq key and rejects an incorrect passphrase", () => {
    saveEncryptedGroqKey({ apiKey: "gsk_transfer_key_111111" });
    addEncryptedGroqKey({ apiKey: "gsk_transfer_key_222222" });
    addEncryptedGroqKey({ apiKey: "gsk_transfer_key_111111" });

    const payload = getGroqCredentialsForTransfer();
    const bundle = createCredentialTransferBundle(payload, "a-long-backup-passphrase");

    expect(JSON.stringify(bundle)).not.toContain("gsk_transfer_key_111111");
    expect(JSON.stringify(bundle)).not.toContain("gsk_transfer_key_222222");
    expect(openCredentialTransferBundle(bundle, "a-long-backup-passphrase").apiKeys).toEqual([
      "gsk_transfer_key_111111",
      "gsk_transfer_key_222222",
    ]);
    expect(() =>
      openCredentialTransferBundle(bundle, "a-different-backup-passphrase")
    ).toThrow(/incorrect|corrupted/i);
  });

  it("merges without duplicating and replaces the saved key pool when requested", () => {
    saveEncryptedGroqKey({ apiKey: "gsk_merge_key_111111" });
    addEncryptedGroqKey({ apiKey: "gsk_merge_key_222222" });

    const merged = importGroqCredentials({
      apiKeys: ["gsk_merge_key_111111", "gsk_merge_key_333333"],
      mode: "merge",
    });
    expect(merged.added).toBe(1);
    expect(merged.status.apiKeys).toHaveLength(3);

    const replaced = importGroqCredentials({
      apiKeys: ["gsk_replace_key_444444"],
      mode: "replace",
    });
    expect(replaced.added).toBe(1);
    expect(replaced.status.apiKeys).toHaveLength(1);
    expect(resolveGroqCredential().apiKey).toBe("gsk_replace_key_444444");

    deleteGroqApiKey(replaced.status.apiKeys[0].id);
    expect(resolveGroqCredential().source).toBe("none");
  });
});

describe("Groq Connection Validation", () => {
  it("reports unconfigured when no key is available", async () => {
    const res = await testGroqConnection(undefined, false);
    expect(res.ok).toBe(false);
    expect(res.errorCategory).toBe("unconfigured");
  });

  it("categorizes auth_invalid on HTTP 401 and connected on HTTP 200", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { id: "llama-3.3-70b-versatile" },
              { id: "meta-llama/llama-4-scout-17b-16e-instruct" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const failRes = await testGroqConnection("gsk_invalid_test_key", false);
    expect(failRes.ok).toBe(false);
    expect(failRes.errorCategory).toBe("auth_invalid");

    const okRes = await testGroqConnection("gsk_valid_test_key", false);
    expect(okRes.ok).toBe(true);
    expect(okRes.errorCategory).toBeNull();
    expect(okRes.availableModels).toContain("llama-3.3-70b-versatile");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
