"use client";

import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
  XCircle,
} from "lucide-react";
import type { GroqIntegrationStatus } from "@/lib/security/credentials";
import type { CredentialTransferBundle } from "@/lib/security/credential-transfer";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  { ssr: false }
);

interface TestResultPayload {
  ok: boolean;
  configured: boolean;
  status: "connected" | "failed";
  errorCategory: string | null;
  message: string;
  testedAt: string;
  availableModels: string[];
}

export function ApiIntegrationsPanel({ onStatusChange }: { onStatusChange?: () => void }) {
  const [status, setStatus] = useState<GroqIntegrationStatus | null>(null);
  const [loading, setLoading] = useState(true);

  // API key form state (never persisted in browser storage)
  const [editingKey, setEditingKey] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [showInput, setShowInput] = useState(false);

  // Model selection
  const [visionModel, setVisionModel] = useState("");
  const [textModel, setTextModel] = useState("");

  // Action states
  const [busy, setBusy] = useState<"test_active" | "test_input" | "save" | "delete" | "models" | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error" | "info";
    message: string;
    errorCategory?: string | null;
  } | null>(null);
  const [liveTest, setLiveTest] = useState<TestResultPayload | null>(null);
  const [transferPanel, setTransferPanel] = useState<"export" | "import" | null>(null);
  const [transferPassphrase, setTransferPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [transferFile, setTransferFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/integrations/groq");
      if (res.ok) {
        const data = (await res.json()) as GroqIntegrationStatus;
        setStatus(data);
        setVisionModel(data.visionModel);
        setTextModel(data.textModel);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  async function handleTestActive() {
    setBusy("test_active");
    setFeedback(null);
    try {
      const res = await fetch("/api/integrations/groq/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        testResult?: TestResultPayload;
        status?: GroqIntegrationStatus;
        error?: string;
      };
      if (data.status) setStatus(data.status);
      if (data.testResult) {
        setLiveTest(data.testResult);
        setFeedback({
          kind: data.testResult.ok ? "success" : "error",
          message: data.testResult.message,
          errorCategory: data.testResult.errorCategory,
        });
      } else if (data.error) {
        setFeedback({ kind: "error", message: data.error });
      }
      onStatusChange?.();
    } finally {
      setBusy(null);
    }
  }

  async function handleTestCandidate() {
    if (!keyInput.trim()) return;
    setBusy("test_input");
    setFeedback(null);
    try {
      const res = await fetch("/api/integrations/groq/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: keyInput.trim() }),
      });
      const data = (await res.json()) as {
        testResult?: TestResultPayload;
        error?: string;
      };
      if (data.testResult) {
        setLiveTest(data.testResult);
        setFeedback({
          kind: data.testResult.ok ? "success" : "error",
          message: data.testResult.ok
            ? `Key validated: ${data.testResult.message} Click "Validate & Save Key" to store encrypted.`
            : data.testResult.message,
          errorCategory: data.testResult.errorCategory,
        });
      } else if (data.error) {
        setFeedback({ kind: "error", message: data.error });
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveKey(e: React.FormEvent) {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setBusy("save");
    setFeedback(null);
    try {
      const res = await fetch("/api/integrations/groq", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: keyInput.trim(),
          action: "add",
          visionModel: visionModel || undefined,
          textModel: textModel || undefined,
        }),
      });
      const data = (await res.json()) as {
        status?: GroqIntegrationStatus;
        testResult?: TestResultPayload;
        error?: string;
        errorCategory?: string;
      };
      if (!res.ok) {
        setFeedback({
          kind: "error",
          message: data.error || "Could not validate and save key.",
          errorCategory: data.errorCategory,
        });
        return;
      }

      if (data.status) setStatus(data.status);
      if (data.testResult) setLiveTest(data.testResult);
      // Immediately clear plaintext input from memory/UI
      setKeyInput("");
      setShowInput(false);
      setEditingKey(false);
      setFeedback({
        kind: "success",
        message: "Groq API key validated, encrypted with AES-256-GCM, and saved securely.",
      });
      onStatusChange?.();
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteSavedKey(keyId?: string) {
    setBusy("delete");
    setFeedback(null);
    try {
      const url = keyId
        ? `/api/integrations/groq?keyId=${encodeURIComponent(keyId)}`
        : "/api/integrations/groq";
      const res = await fetch(url, { method: "DELETE" });
      const data = (await res.json()) as { status?: GroqIntegrationStatus; error?: string };
      if (!res.ok) {
        setFeedback({ kind: "error", message: data.error || "Failed to delete saved key." });
        return;
      }
      if (data.status) setStatus(data.status);
      setConfirmDelete(false);
      setFeedback({
        kind: "info",
        message: keyId
          ? "API key removed. Remaining saved keys will continue rotating."
          : data.status?.hasEnvKey
          ? "All saved keys deleted. Safely fell back to server GROQ_API_KEY environment variable."
          : "All saved keys deleted. Groq is now Not Configured.",
      });
      onStatusChange?.();
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveModels() {
    setBusy("models");
    setFeedback(null);
    try {
      const res = await fetch("/api/integrations/groq", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visionModel, textModel }),
      });
      const data = (await res.json()) as { status?: GroqIntegrationStatus; error?: string };
      if (res.ok && data.status) {
        setStatus(data.status);
        setFeedback({ kind: "success", message: "Active Groq model preferences updated." });
        onStatusChange?.();
      } else {
        setFeedback({ kind: "error", message: data.error || "Failed to update models." });
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleExportKeys(e: React.FormEvent) {
    e.preventDefault();
    if (transferPassphrase !== confirmPassphrase) {
      setFeedback({ kind: "error", message: "The backup passphrases do not match." });
      return;
    }

    setTransferBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/integrations/groq/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export", passphrase: transferPassphrase }),
      });
      const data = (await res.json()) as {
        bundle?: CredentialTransferBundle;
        error?: string;
      };
      if (!res.ok || !data.bundle) {
        setFeedback({ kind: "error", message: data.error || "Could not export saved keys." });
        return;
      }

      const blob = new Blob([JSON.stringify(data.bundle, null, 2)], {
        type: "application/json",
      });
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = `stockmind-groq-keys-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);

      setTransferPassphrase("");
      setConfirmPassphrase("");
      setTransferPanel(null);
      setFeedback({
        kind: "success",
        message: "Encrypted backup downloaded. Keep its passphrase somewhere separate and safe.",
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not export saved keys.",
      });
    } finally {
      setTransferBusy(false);
    }
  }

  async function handleImportKeys(e: React.FormEvent) {
    e.preventDefault();
    if (!transferFile) {
      setFeedback({ kind: "error", message: "Choose a StockMind backup file first." });
      return;
    }
    if (transferFile.size > 100_000) {
      setFeedback({ kind: "error", message: "The backup file is too large to import." });
      return;
    }
    if (importMode === "replace" && !replaceConfirmed) {
      setFeedback({ kind: "error", message: "Confirm replacement of the current saved keys." });
      return;
    }

    setTransferBusy(true);
    setFeedback(null);
    try {
      let bundle: unknown;
      try {
        bundle = JSON.parse(await transferFile.text());
      } catch {
        setFeedback({ kind: "error", message: "The selected file is not valid JSON." });
        return;
      }

      const res = await fetch("/api/integrations/groq/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "import",
          passphrase: transferPassphrase,
          mode: importMode,
          bundle,
        }),
      });
      const data = (await res.json()) as {
        added?: number;
        status?: GroqIntegrationStatus;
        error?: string;
      };
      if (!res.ok || !data.status) {
        setFeedback({ kind: "error", message: data.error || "Could not import saved keys." });
        return;
      }

      setStatus(data.status);
      setLiveTest(null);
      setTransferPassphrase("");
      setConfirmPassphrase("");
      setTransferFile(null);
      setReplaceConfirmed(false);
      setTransferPanel(null);
      setFeedback({
        kind: "success",
        message:
          importMode === "replace"
            ? `Replaced the saved Groq key pool with ${data.added ?? 0} imported key(s). Run Test Connection to check them.`
            : `Added ${data.added ?? 0} new key(s); existing saved keys were kept. Run Test Connection to check them.`,
      });
      onStatusChange?.();
    } catch (error) {
      setFeedback({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not import saved keys.",
      });
    } finally {
      setTransferBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-xs text-[var(--sm-muted)]">
        <Loader2 className="w-4 h-4 animate-spin mr-2" />
        Loading API & Integrations...
      </div>
    );
  }

  const availableModels = liveTest?.availableModels?.length
    ? liveTest.availableModels
    : status?.availableModels || [];

  const sourceLabel =
    status?.activeSource === "saved_encrypted"
      ? "User-Saved Encrypted Key (AES-256-GCM)"
      : status?.activeSource === "env_fallback"
      ? "Server Environment Fallback (.env.local)"
      : "Not Configured";

  return (
    <div className="space-y-6 sm-animate-in">
      {/* Main Groq Provider Card */}
      <div className="sm-card p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {/* 3D Connection Hub Stage */}
            <div className="w-16 h-14 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
              <GlbModelStage
                modelUrl="/models/dashboard/quick-launch-hub.glb"
                className="w-full h-14"
                cameraZ={3.3}
                fallbackLabel="API Hub"
              />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight">Groq AI Inference</h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    status?.configured
                      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                      : "bg-slate-500/15 text-slate-400 border-slate-500/30"
                  }`}
                >
                  {status?.configured ? "Configured" : "Not Configured"}
                </span>
                {status?.lastTestStatus === "connected" && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-500/15 text-cyan-400 border border-cyan-500/30">
                    <CheckCircle2 className="w-3 h-3" /> Connected
                  </span>
                )}
                {status?.lastTestStatus === "failed" && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-500/15 text-red-400 border border-red-500/30">
                    <XCircle className="w-3 h-3" /> Failed
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--sm-muted)] mt-0.5">
                Powers AI Vision Inspection & Marketplace Metadata Generation strictly via server-side API routes.
              </p>
            </div>
          </div>

          {Boolean(status?.apiKeys.length) && (
            <div className="space-y-2 border-t border-[var(--sm-border)] pt-3">
              <div className="text-xs font-semibold">
                Saved API keys ({status?.apiKeys.length})
                <span className="ml-2 font-normal text-[var(--sm-muted)]">
                  Requests are distributed round-robin across these keys.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {status?.apiKeys.map((key, index) => (
                  <div
                    key={key.id}
                    className="inline-flex items-center gap-2 rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] px-2.5 py-1.5 text-xs"
                  >
                    <span className="text-[var(--sm-muted)]">Key {index + 1}</span>
                    <code>{key.maskedKey}</code>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedKey(key.id)}
                      disabled={busy !== null}
                      className="text-red-400 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                      title={`Remove API key ${index + 1}`}
                      aria-label={`Remove API key ${index + 1}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleTestActive}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy === "test_active" ? "animate-spin" : ""}`} />
              {busy === "test_active" ? "Testing..." : "Test Connection"}
            </button>

            <button
              onClick={() => {
                setEditingKey((v) => !v);
                setKeyInput("");
                setShowInput(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 hover:opacity-90 transition cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Add API Key
            </button>

            {status?.hasSavedKey && (
              <button
                onClick={() => setConfirmDelete(true)}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete All
              </button>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold">Backup &amp; Restore Saved Groq Keys</h3>
              <p className="mt-1 text-[11px] text-[var(--sm-muted)]">
                Password-protected encrypted backup. Sign in under Account &amp; Security first.
                Render environment secrets are not included; a lost passphrase cannot be recovered.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setTransferPanel(transferPanel === "export" ? null : "export");
                  setTransferPassphrase("");
                  setConfirmPassphrase("");
                }}
                disabled={!status?.apiKeys.length || transferBusy}
                className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-surface)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Export All Keys
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransferPanel(transferPanel === "import" ? null : "import");
                  setTransferPassphrase("");
                  setTransferFile(null);
                  setReplaceConfirmed(false);
                }}
                disabled={transferBusy}
                className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-surface)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer disabled:opacity-50"
              >
                <UploadCloud className="w-3.5 h-3.5" /> Import Backup
              </button>
            </div>
          </div>

          {transferPanel === "export" && (
            <form
              onSubmit={handleExportKeys}
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--sm-border)]"
            >
              <label className="space-y-1 text-[11px] text-[var(--sm-muted)]">
                Backup passphrase (12+ characters)
                <input
                  type="password"
                  value={transferPassphrase}
                  onChange={(event) => setTransferPassphrase(event.target.value)}
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  required
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                />
              </label>
              <label className="space-y-1 text-[11px] text-[var(--sm-muted)]">
                Confirm passphrase
                <input
                  type="password"
                  value={confirmPassphrase}
                  onChange={(event) => setConfirmPassphrase(event.target.value)}
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  required
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                />
              </label>
              <button
                type="submit"
                disabled={transferBusy || transferPassphrase.length < 12}
                className="sm:col-span-2 justify-self-start px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer disabled:opacity-50"
              >
                {transferBusy ? "Creating Encrypted Backup..." : "Download Encrypted Backup"}
              </button>
            </form>
          )}

          {transferPanel === "import" && (
            <form
              onSubmit={handleImportKeys}
              className="space-y-2.5 pt-2 border-t border-[var(--sm-border)]"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1 text-[11px] text-[var(--sm-muted)]">
                  Backup file (.json)
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={(event) => setTransferFile(event.target.files?.[0] ?? null)}
                    required
                    className="w-full text-xs file:mr-2 file:px-2 file:py-1 file:rounded-md file:border-0 file:bg-[var(--sm-surface)] file:text-[var(--sm-text)]"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-[var(--sm-muted)]">
                  Backup passphrase
                  <input
                    type="password"
                    value={transferPassphrase}
                    onChange={(event) => setTransferPassphrase(event.target.value)}
                    minLength={12}
                    maxLength={128}
                    autoComplete="current-password"
                    required
                    className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="radio"
                  name="groq-import-mode"
                  checked={importMode === "merge"}
                  onChange={() => {
                    setImportMode("merge");
                    setReplaceConfirmed(false);
                  }}
                />
                Merge backup keys with the currently saved keys (recommended)
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="radio"
                  name="groq-import-mode"
                  checked={importMode === "replace"}
                  onChange={() => setImportMode("replace")}
                />
                Replace the current saved key pool
              </label>
              {importMode === "replace" && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-300">
                  <input
                    type="checkbox"
                    checked={replaceConfirmed}
                    onChange={(event) => setReplaceConfirmed(event.target.checked)}
                    className="mt-0.5"
                  />
                  I understand this removes the currently saved Groq keys.
                </label>
              )}
              <button
                type="submit"
                disabled={
                  transferBusy ||
                  transferPassphrase.length < 12 ||
                  (importMode === "replace" && !replaceConfirmed)
                }
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer disabled:opacity-50"
              >
                {transferBusy ? "Restoring Keys..." : "Restore Saved Keys"}
              </button>
            </form>
          )}
        </div>

        {/* Status Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[var(--sm-border)]">
          <InfoTile label="Active Priority Source" value={sourceLabel} />
          <InfoTile
            label="Masked API Key"
            value={status?.maskedKey || "None"}
            mono
          />
          <InfoTile
            label="Active Models"
            value={`${status?.visionModel || "—"} / ${status?.textModel || "—"}`}
          />
          <InfoTile
            label="Last Connection Test"
            value={
              status?.lastTestedAt
                ? `${new Date(status.lastTestedAt).toLocaleString()} (${status.lastTestStatus})`
                : "Not tested yet"
            }
          />
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`rounded-xl p-3 text-xs border flex items-start gap-2 ${
              feedback.kind === "success"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : feedback.kind === "error"
                ? "bg-red-500/10 border-red-500/30 text-red-300"
                : "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
            }`}
          >
            {feedback.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : feedback.kind === "error" ? (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div>
              <div>{feedback.message}</div>
              {feedback.errorCategory && (
                <div className="mt-0.5 opacity-80 font-mono">
                  Error category: {feedback.errorCategory}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Delete Confirmation Dialog */}
        {confirmDelete && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-red-300">Delete all saved encrypted Groq keys?</div>
                <p className="text-[var(--sm-muted)] mt-0.5">
                  {status?.hasEnvKey
                    ? "The saved key will be removed and StockMind AI will safely fall back to GROQ_API_KEY in .env.local."
                    : "The saved key will be removed and Groq AI features will become Not Configured until a new key is added."}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-1.5 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteSavedKey()}
                disabled={busy === "delete"}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500 text-white cursor-pointer disabled:opacity-50"
              >
                {busy === "delete" ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        )}

        {/* Recovery Warning Banner (only if .master.key was lost while encrypted DB data exists) */}
        {status?.masterKeyRecoveryRequired && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-300">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Encryption Master Key Missing (Recovery Mode)</div>
                <p className="mt-0.5 opacity-90">
                  Saved encrypted credentials exist, but the server master key file is missing. Restore your private <code>.master.key</code> backup, or click Delete Key to clear the unreadable credential and enter a new key.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Add API Key Form */}
        {editingKey && (
          <form
            onSubmit={handleSaveKey}
            className="rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">
                Add another encrypted Groq API key
              </span>
              <span className="text-[11px] text-[var(--sm-muted)]">
                Validated server-side and encrypted automatically
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[240px]">
                <input
                  type={showInput ? "text" : "password"}
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="gsk_..."
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pr-10 pl-3 py-2 rounded-lg text-xs font-mono bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                />
                <button
                  type="button"
                  onClick={() => setShowInput((s) => !s)}
                  className="absolute right-2.5 top-2 text-[var(--sm-muted)] hover:text-[var(--sm-text)] cursor-pointer"
                  title={showInput ? "Hide key" : "Show key while typing"}
                >
                  {showInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <button
                type="button"
                onClick={handleTestCandidate}
                disabled={!keyInput.trim() || busy !== null}
                className="px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-surface)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer disabled:opacity-50"
              >
                {busy === "test_input" ? "Testing..." : "Test Key"}
              </button>

              <button
                type="submit"
                disabled={!keyInput.trim() || busy !== null}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {busy === "save" ? "Validating & Saving..." : "Validate & Save Key"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Model Configuration & Available Models */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-3">
          <h3 className="text-sm font-semibold">Model Preferences</h3>
          <div className="space-y-2.5">
            <div className="space-y-1">
              <label className="text-xs text-[var(--sm-muted)]">Vision Model (AI Inspector)</label>
              <input
                value={visionModel}
                onChange={(e) => setVisionModel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[var(--sm-muted)]">Text Model (Metadata Studio)</label>
              <input
                value={textModel}
                onChange={(e) => setTextModel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
              />
            </div>
            <button
              onClick={handleSaveModels}
              disabled={busy !== null}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
            >
              {busy === "models" ? "Saving..." : "Save Model Preferences"}
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-3">
          <h3 className="text-sm font-semibold">
            Discovered Groq Models ({availableModels.length})
          </h3>
          {availableModels.length === 0 ? (
            <p className="text-xs text-[var(--sm-muted)]">
              Run <strong>Test Connection</strong> to query live available models from Groq.
            </p>
          ) : (
            <div className="max-h-44 overflow-y-auto flex flex-wrap gap-1.5">
              {availableModels.map((m) => (
                <span
                  key={m}
                  className="px-2 py-0.5 rounded text-[11px] font-mono bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
                >
                  {m}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Security & Priority Rules */}
      <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 text-xs text-[var(--sm-muted)] space-y-1.5">
        <div className="font-semibold text-[var(--sm-text)] flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[var(--sm-cyan)]" />
          Credential Priority & Security Architecture
        </div>
        <p>
          1. <strong>User-saved encrypted key</strong> (AES-256-GCM in SQLite using an automatically generated private server master key) takes highest priority.
        </p>
        <p>
          2. <strong>Server environment fallback</strong> (<code>GROQ_API_KEY</code> in{" "}
          <code>.env.local</code>) is used automatically if no saved key exists or after deleting a saved key.
        </p>
        <p>
          3. API keys are encrypted at rest and not returned in plaintext. Export creates a password-protected encrypted backup; the passphrase is never stored. Groq calls execute strictly server-side.
        </p>
      </div>
    </div>
  );
}

function InfoTile({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-3">
      <div className="text-[11px] text-[var(--sm-muted)]">{label}</div>
      <div className={`text-xs font-medium mt-1 truncate ${mono ? "font-mono" : ""}`} title={value}>
        {value}
      </div>
    </div>
  );
}
