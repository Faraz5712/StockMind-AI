"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSearch,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
  Wand2,
} from "lucide-react";
import {
  VECTORCRAFT_LIMITS,
  type ArtboardUnit,
  type BatchExportFormat,
  type BatchWorkflowKind,
  type LiveOption2Job,
  type PlacementMode,
} from "@/lib/vectorcraft-batch";
import {
  runVectorCraftDocumentPipeline,
  type VectorCraftEditorApi,
} from "@/lib/vectorcraft-runner";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  { ssr: false }
);

export type UploadWorkflowIntent =
  | "metadata_only"
  | "vectorize_metadata"
  | "inspect_check"
  | "upload_only";

interface MarketplaceOption {
  id: string;
  name: string;
}

interface SavedActionSetOption {
  id: string;
  name: string;
  actions: Array<{ name: string; stepCount: number }>;
  rawVcactions: string;
}

interface WizardStepState {
  label: string;
  status: "pending" | "active" | "done" | "failed" | "skipped";
}

interface WizardQueueItem {
  queueId: string;
  file: File;
  filename: string;
  sizeBytes: number;
  intent: UploadWorkflowIntent;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  steps: WizardStepState[];
  assetId?: string;
  vectorAssetId?: string;
  vectorFilename?: string;
  reportSummary?: string;
  readinessBadge?: "pass" | "warning" | "needs_fix";
  warnings?: string[];
  error?: string;
}

const TRACE_PRESETS = [
  "Default",
  "6 Colors",
  "16 Colors",
  "3 Colors",
  "High Fidelity Photo",
  "Low Fidelity Photo",
  "Black and White Logo",
  "Line Art",
  "Silhouettes",
];

function buildInitialSteps(intent: UploadWorkflowIntent): WizardStepState[] {
  switch (intent) {
    case "metadata_only":
      return [
        { label: "Upload & Validate", status: "pending" },
        { label: "AI Metadata", status: "pending" },
      ];
    case "vectorize_metadata":
      return [
        { label: "Upload & Validate", status: "pending" },
        { label: "Vectorize / Action", status: "pending" },
        { label: "Save Vector Version", status: "pending" },
        { label: "Vector Metadata", status: "pending" },
      ];
    case "inspect_check":
      return [
        { label: "Upload & Validate", status: "pending" },
        { label: "Tech & AI Inspect", status: "pending" },
        { label: "Duplicate Check", status: "pending" },
      ];
    case "upload_only":
      return [{ label: "Upload & Validate", status: "pending" }];
  }
}

export function UploadWorkflowWizard({
  profiles,
  groqConfigured,
  onCompleteRefresh,
  onOpenInspector,
  onNavigate,
  onLaunchLiveVectorCraft,
}: {
  profiles: MarketplaceOption[];
  groqConfigured: boolean;
  onCompleteRefresh: () => Promise<void> | void;
  onOpenInspector: (assetId: string) => void;
  onNavigate: (section: string) => void;
  onLaunchLiveVectorCraft?: (job: LiveOption2Job) => void;
}) {
  const [intent, setIntent] = useState<UploadWorkflowIntent>("metadata_only");
  const [dragActive, setDragActive] = useState(false);

  // Shared metadata config (Options 1 & 2)
  const [marketplaceId, setMarketplaceId] = useState("adobe_stock");
  const [language, setLanguage] = useState("en");

  // Option 2 VectorCraft config (Default A4 4000 x 5350 px + .eps/.jpg/.svg)
  const [artboardWidth, setArtboardWidth] = useState("4000");
  const [artboardHeight, setArtboardHeight] = useState("5350");
  const [artboardUnit, setArtboardUnit] = useState<ArtboardUnit>("Pixels");
  const [placementMode, setPlacementMode] = useState<PlacementMode>("fit");
  const [vcWorkflow, setVcWorkflow] = useState<BatchWorkflowKind>("image_trace_expand");
  const [tracePreset, setTracePreset] = useState("6 Colors");
  const [selectedFormats, setSelectedFormats] = useState<Set<BatchExportFormat>>(
    () => new Set(["eps", "jpg", "svg"])
  );
  const [preserveBaseName, setPreserveBaseName] = useState(true);
  const [actionSets, setActionSets] = useState<SavedActionSetOption[]>([]);
  const [selectedActionSetId, setSelectedActionSetId] = useState("");
  const [selectedActionName, setSelectedActionName] = useState("");
  const [rasterSizingMode, setRasterSizingMode] = useState<"dimensions" | "resolution">("dimensions");
  const [rasterWidth, setRasterWidth] = useState("4000");
  const [rasterHeight, setRasterHeight] = useState("5350");
  const [rasterPpi, setRasterPpi] = useState("300");
  const [rasterQuality, setRasterQuality] = useState("92");
  const [rasterBg, setRasterBg] = useState<"transparent" | "white" | "black">("white");

  // Option 4 auto-analyze flag
  const [autoAnalyzeUploadOnly, setAutoAnalyzeUploadOnly] = useState(true);

  // VectorCraft WASM iframe (lazy-mounted only when Option 2 is active or queued)
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [vcReady, setVcReady] = useState(false);
  const [vcLoadError, setVcLoadError] = useState(false);

  // Queue & execution controls
  const [queue, setQueue] = useState<WizardQueueItem[]>([]);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  pausedRef.current = paused;

  const needsVectorCraft =
    !onLaunchLiveVectorCraft &&
    (intent === "vectorize_metadata" ||
      queue.some((q) => q.intent === "vectorize_metadata" && q.status !== "completed"));

  // Always load saved VectorCraft action sets on mount so they are immediately visible
  useEffect(() => {
    let active = true;
    fetch("/api/vectorcraft/actions", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { actionSets?: SavedActionSetOption[] } | null) => {
        if (!active) return;
        const sets = data?.actionSets || [];
        setActionSets(sets);
        if (sets.length > 0) {
          setSelectedActionSetId((prev) => prev || sets[0].id);
          setSelectedActionName((prev) => prev || sets[0].actions[0]?.name || "");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Poll VectorCraft iframe API when mounted
  useEffect(() => {
    if (!needsVectorCraft) return;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      try {
        const api = frameRef.current?.contentWindow?.vectorcraft as
          | VectorCraftEditorApi
          | undefined;
        if (api) {
          setVcReady(true);
          setVcLoadError(false);
          window.clearInterval(timer);
          return;
        }
      } catch {
        // ignore cross-frame until ready
      }
      if (attempts >= 180) {
        setVcLoadError(true);
        window.clearInterval(timer);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [needsVectorCraft]);

  const updateItem = useCallback((queueId: string, patch: Partial<WizardQueueItem>) => {
    setQueue((prev) => prev.map((x) => (x.queueId === queueId ? { ...x, ...patch } : x)));
  }, []);

  const setStepStatus = useCallback(
    (queueId: string, stepIndex: number, status: WizardStepState["status"]) => {
      setQueue((prev) =>
        prev.map((item) => {
          if (item.queueId !== queueId) return item;
          const nextSteps = item.steps.map((s, idx) =>
            idx === stepIndex ? { ...s, status } : s
          );
          return { ...item, steps: nextSteps };
        })
      );
    },
    []
  );

  async function waitForVectorCraftApi(timeoutMs = 30_000): Promise<VectorCraftEditorApi> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (cancelledRef.current) throw new Error("Cancelled by user.");
      try {
        const api = frameRef.current?.contentWindow?.vectorcraft as
          | VectorCraftEditorApi
          | undefined;
        if (api) return api;
      } catch {
        // wait
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error("VectorCraft WASM engine did not become ready in time.");
  }

  async function runSingleItem(
    item: WizardQueueItem
  ): Promise<Array<{ assetId: string; filename: string; sizeBytes: number }>> {
    updateItem(item.queueId, {
      status: "running",
      error: undefined,
      steps: buildInitialSteps(item.intent),
    });

    // STEP 0: Upload & Validate
    setStepStatus(item.queueId, 0, "active");
    const form = new FormData();
    form.append("files", item.file);
    form.append(
      "autoAnalyze",
      item.intent === "upload_only" && autoAnalyzeUploadOnly ? "true" : "false"
    );

    const upRes = await fetch("/api/assets", { method: "POST", body: form });
    const upData = (await upRes.json()) as {
      results?: Array<{
        filename: string;
        ok: boolean;
        assetId?: string;
        error?: string;
        warnings?: string[];
      }>;
      error?: string;
    };

    const okResults = (upData.results || []).filter((r) => r.ok && r.assetId);
    if (okResults.length === 0) {
      setStepStatus(item.queueId, 0, "failed");
      const msg = upData.results?.[0]?.error || upData.error || "Upload validation failed.";
      throw new Error(msg);
    }

    const primaryId = okResults[0].assetId!;
    const warnings = okResults.flatMap((r) => r.warnings || []);
    updateItem(item.queueId, { assetId: primaryId, warnings });
    setStepStatus(item.queueId, 0, "done");

    if (item.intent === "upload_only") {
      updateItem(item.queueId, {
        status: "completed",
        reportSummary:
          okResults.length > 1
            ? `Uploaded ${okResults.length} assets from archive.`
            : "Uploaded & validated.",
      });
      return [];
    }

    // OPTION 1: Generate Metadata Only
    if (item.intent === "metadata_only") {
      setStepStatus(item.queueId, 1, "active");
      const metaOutputs: string[] = [];
      for (const r of okResults) {
        const mRes = await fetch(`/api/assets/${r.assetId}/metadata`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "generate", marketplaceId, language }),
        });
        const mData = (await mRes.json()) as {
          title?: string;
          keywords?: string[];
          error?: string;
        };
        if (!mRes.ok) {
          setStepStatus(item.queueId, 1, "failed");
          throw new Error(
            mData.error ||
              "AI Metadata generation failed. Check Groq API key configuration in API Integrations."
          );
        }
        metaOutputs.push(
          `${mData.title || r.filename} (${mData.keywords?.length || 0} keywords)`
        );
      }
      setStepStatus(item.queueId, 1, "done");
      updateItem(item.queueId, {
        status: "completed",
        reportSummary: `Metadata ready: ${metaOutputs.join(" · ")}`,
      });
      return [];
    }

    // OPTION 3: Check / Inspect Image & File
    if (item.intent === "inspect_check") {
      setStepStatus(item.queueId, 1, "active");
      let worstBadge: "pass" | "warning" | "needs_fix" = "pass";
      let totalFindings = 0;

      for (const r of okResults) {
        const aRes = await fetch(`/api/assets/${r.assetId}/analyze`, { method: "POST" });
        const aData = (await aRes.json()) as {
          overallStatus?: string;
          findings?: unknown[];
          error?: string;
        };
        if (!aRes.ok) {
          setStepStatus(item.queueId, 1, "failed");
          throw new Error(aData.error || "Technical & AI inspection failed.");
        }
        totalFindings += aData.findings?.length || 0;
        if (aData.overallStatus === "needs_fix") worstBadge = "needs_fix";
        else if (aData.overallStatus === "warning" && worstBadge === "pass") {
          worstBadge = "warning";
        }
      }
      setStepStatus(item.queueId, 1, "done");

      setStepStatus(item.queueId, 2, "active");
      let dupCount = 0;
      for (const r of okResults) {
        const dRes = await fetch(`/api/assets/${r.assetId}/duplicates`, { method: "POST" });
        if (dRes.ok) {
          const dData = (await dRes.json()) as { matches?: unknown[] };
          dupCount += dData.matches?.length || 0;
        }
      }
      setStepStatus(item.queueId, 2, "done");
      updateItem(item.queueId, {
        status: "completed",
        readinessBadge: worstBadge,
        reportSummary: `${totalFindings} finding(s), ${dupCount} similarity match(es).`,
      });
      return [];
    }

    // OPTION 2: If live VectorCraft handoff callback is wired, upload here and hand off to visible VectorCraft Studio!
    if (item.intent === "vectorize_metadata") {
      if (item.sizeBytes > VECTORCRAFT_LIMITS.maxFileBytes) {
        setStepStatus(item.queueId, 1, "failed");
        throw new Error("File exceeds VectorCraft's 50 MB transfer limit.");
      }

      if (onLaunchLiveVectorCraft) {
        setStepStatus(item.queueId, 1, "active");
        updateItem(item.queueId, {
          status: "completed",
          reportSummary: "Uploaded! Launching live in VectorCraft Studio…",
        });
        return okResults.map((r) => ({
          assetId: r.assetId!,
          filename: r.filename || item.filename,
          sizeBytes: item.sizeBytes,
        }));
      }

      setStepStatus(item.queueId, 1, "active");
      const api = await waitForVectorCraftApi();
      const sourceBytes = new Uint8Array(await item.file.arrayBuffer());
      const activeSet = actionSets.find((s) => s.id === selectedActionSetId) || null;

      const outputs = await runVectorCraftDocumentPipeline({
        api,
        filename: item.filename,
        sourceBytes,
        artboardWidth: Number(artboardWidth),
        artboardHeight: Number(artboardHeight),
        artboardUnit,
        placementMode,
        workflowKind: vcWorkflow,
        tracePreset,
        savedActionSet: activeSet
          ? { name: activeSet.name, rawVcactions: activeSet.rawVcactions }
          : null,
        savedActionName: selectedActionName,
        preserveBaseName,
        formats: Array.from(selectedFormats),
        rasterOptions: {
          sizingMode: "dimensions",
          width: Number(artboardWidth) || 4000,
          height: Number(artboardHeight) || 5350,
          ppi: 300,
          quality: 92,
          background: "white",
        },
      });
      if (outputs.length === 0) {
        setStepStatus(item.queueId, 1, "failed");
        throw new Error("VectorCraft did not produce any output files.");
      }
      setStepStatus(item.queueId, 1, "done");

      // Step 2: Save all exported versions (original remains untouched)
      setStepStatus(item.queueId, 2, "active");
      const savedAssets: Array<{ id: string; originalFilename: string; revisionNumber?: number }> = [];
      for (const out of outputs) {
        const verForm = new FormData();
        const arrBuf = new ArrayBuffer(out.bytes.byteLength);
        new Uint8Array(arrBuf).set(out.bytes);
        verForm.set("file", new File([arrBuf], out.filename));

        const verRes = await fetch(`/api/assets/${primaryId}/vectorcraft/versions`, {
          method: "POST",
          body: verForm,
        });
        const verData = (await verRes.json()) as {
          asset?: { id: string; originalFilename: string };
          revisionNumber?: number;
          error?: string;
        };
        if (!verRes.ok || !verData.asset) {
          setStepStatus(item.queueId, 2, "failed");
          throw new Error(verData.error || `Could not save ${out.filename}.`);
        }
        savedAssets.push({
          id: verData.asset.id,
          originalFilename: verData.asset.originalFilename,
          revisionNumber: verData.revisionNumber,
        });
      }
      const primarySaved = savedAssets[0];
      updateItem(item.queueId, {
        vectorAssetId: primarySaved.id,
        vectorFilename: savedAssets.map((s) => s.originalFilename).join(", "),
      });
      setStepStatus(item.queueId, 2, "done");

      // Step 3: Generate SEO Metadata for saved versions
      setStepStatus(item.queueId, 3, "active");
      let lastMetaTitle = "";
      let lastKwCount = 0;
      for (const saved of savedAssets) {
        const mRes = await fetch(`/api/assets/${saved.id}/metadata`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "generate", marketplaceId, language }),
        });
        const mData = (await mRes.json()) as {
          title?: string;
          keywords?: string[];
          error?: string;
        };
        if (!mRes.ok) {
          setStepStatus(item.queueId, 3, "failed");
          throw new Error(
            `Saved ${savedAssets.map((s) => s.originalFilename).join(", ")}, but metadata failed: ${
              mData.error || "Groq key unavailable"
            }`
          );
        }
        lastMetaTitle = mData.title || lastMetaTitle;
        lastKwCount = mData.keywords?.length || lastKwCount;
      }
      setStepStatus(item.queueId, 3, "done");
      updateItem(item.queueId, {
        status: "completed",
        reportSummary: `Saved ${savedAssets.map((s) => s.originalFilename).join(", ")} + SEO metadata: ${
          lastMetaTitle || "Ready"
        } (${lastKwCount} kw)`,
      });
    }
    return [];
  }

  async function processQueueItems(items: WizardQueueItem[]) {
    cancelledRef.current = false;
    setPaused(false);
    setRunning(true);

    const liveHandOffItems: Array<{ assetId: string; filename: string; sizeBytes: number }> = [];

    for (const item of items) {
      while (pausedRef.current && !cancelledRef.current) {
        await new Promise((r) => setTimeout(r, 250));
      }
      if (cancelledRef.current) {
        updateItem(item.queueId, { status: "cancelled", error: "Cancelled by user." });
        continue;
      }
      try {
        const uploadedForLive = await runSingleItem(item);
        if (uploadedForLive.length > 0) {
          liveHandOffItems.push(...uploadedForLive);
        }
      } catch (err) {
        updateItem(item.queueId, {
          status: "failed",
          error: err instanceof Error ? err.message : "Workflow step failed.",
        });
      }
    }

    setRunning(false);
    await onCompleteRefresh();
    if (liveHandOffItems.length > 0 && onLaunchLiveVectorCraft) {
      const activeSet = actionSets.find((s) => s.id === selectedActionSetId) || null;
      onLaunchLiveVectorCraft({
        jobId: crypto.randomUUID(),
        items: liveHandOffItems,
        artboardWidth: Number(artboardWidth) || 4000,
        artboardHeight: Number(artboardHeight) || 5350,
        artboardUnit,
        placementMode,
        workflowKind: vcWorkflow,
        tracePreset,
        savedActionSet: activeSet
          ? { name: activeSet.name, rawVcactions: activeSet.rawVcactions }
          : null,
        savedActionName: selectedActionName,
        preserveBaseName,
        formats: Array.from(selectedFormats),
        rasterOptions: {
          sizingMode: rasterSizingMode,
          width: Number(rasterWidth) || 4000,
          height: Number(rasterHeight) || 5350,
          ppi: Number(rasterPpi) || 300,
          quality: Number(rasterQuality) || 92,
          background: rasterBg,
        },
        marketplaceId,
        language,
        omitDescription: true,
      });
    }
  }

  function handleIntakeFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const newItems: WizardQueueItem[] = Array.from(fileList).map((file) => ({
      queueId: crypto.randomUUID(),
      file,
      filename: file.name,
      sizeBytes: file.size,
      intent,
      status: "queued",
      steps: buildInitialSteps(intent),
    }));
    setQueue((prev) => [...newItems, ...prev]);
    if (!running) {
      void processQueueItems(newItems);
    }
  }

  const completedCount = queue.filter((q) => q.status === "completed").length;
  const failedCount = queue.filter((q) => q.status === "failed").length;
  const pct = queue.length > 0 ? Math.round(((completedCount + failedCount) / queue.length) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* 1. Workflow Intent Selector */}
      <div className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">
              1. Choose Post-Upload Workflow (Auto-runs on file drop)
            </h2>
            <p className="text-[11px] text-[var(--sm-muted)]">
              Original uploaded files remain immutable. Choose what StockMind should run right after upload.
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
              groqConfigured
                ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-300"
                : "border-amber-400/35 bg-amber-500/10 text-amber-200"
            }`}
          >
            {groqConfigured ? "Groq AI Ready" : "Groq Key Not Configured (Metadata will report error)"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <IntentCard
            active={intent === "metadata_only"}
            onClick={() => setIntent("metadata_only")}
            icon={<Sparkles className="w-4 h-4 text-cyan-400" />}
            title="Option 1: Generate Metadata Only"
            stepsText="Upload → AI Metadata (Title, Desc, Keywords) → Ready"
          />
          <IntentCard
            active={intent === "vectorize_metadata"}
            onClick={() => setIntent("vectorize_metadata")}
            icon={<Wand2 className="w-4 h-4 text-violet-400" />}
            title="Option 2: Vectorize → Metadata → Save"
            stepsText="Upload → VectorCraft Action → Save Vector → Vector Metadata"
          />
          <IntentCard
            active={intent === "inspect_check"}
            onClick={() => setIntent("inspect_check")}
            icon={<ShieldCheck className="w-4 h-4 text-emerald-400" />}
            title="Option 3: Check / Inspect File"
            stepsText="Upload → Tech & AI Inspect → Duplicate Check → Report"
          />
          <IntentCard
            active={intent === "upload_only"}
            onClick={() => setIntent("upload_only")}
            icon={<UploadCloud className="w-4 h-4 text-slate-300" />}
            title="Upload Only (Manual)"
            stepsText="Upload & Validate only (optional auto-inspect)"
          />
        </div>

        {/* Dynamic Config Strip for Selected Intent */}
        {(intent === "metadata_only" || intent === "vectorize_metadata") && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--sm-border)]">
            <label className="text-[11px] text-[var(--sm-muted)] space-y-1">
              Target Marketplace
              <select
                value={marketplaceId}
                onChange={(e) => setMarketplaceId(e.target.value)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1.5 text-xs text-[var(--sm-text)]"
              >
                {profiles.length > 0 ? (
                  profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                ) : (
                  <option value="adobe_stock">Adobe Stock</option>
                )}
              </select>
            </label>
            <label className="text-[11px] text-[var(--sm-muted)] space-y-1">
              Metadata Language
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1.5 text-xs text-[var(--sm-text)]"
              >
                <option value="en">English (en)</option>
                <option value="es">Spanish (es)</option>
                <option value="de">German (de)</option>
                <option value="fr">French (fr)</option>
                <option value="ja">Japanese (ja)</option>
              </select>
            </label>
          </div>
        )}

        {intent === "vectorize_metadata" && (
          <div className="rounded-xl border border-violet-400/25 bg-violet-500/5 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-violet-200 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                VectorCraft Quick Pipeline Config (50 MB max per file)
              </span>
              <span className="text-[11px] text-cyan-300">
                {onLaunchLiveVectorCraft || vcReady
                  ? "VectorCraft WASM Ready"
                  : vcLoadError
                  ? "VectorCraft WASM failed to load"
                  : "Initializing VectorCraft WASM…"}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <label className="text-[10px] text-[var(--sm-muted)]">
                Transform / Artboard W
                <input
                  type="number"
                  value={artboardWidth}
                  onChange={(e) => {
                    setArtboardWidth(e.target.value);
                    setRasterWidth(e.target.value);
                  }}
                  className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[10px] text-[var(--sm-muted)]">
                Transform / Artboard H
                <input
                  type="number"
                  value={artboardHeight}
                  onChange={(e) => {
                    setArtboardHeight(e.target.value);
                    setRasterHeight(e.target.value);
                  }}
                  className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[10px] text-[var(--sm-muted)]">
                Unit
                <select
                  value={artboardUnit}
                  onChange={(e) => setArtboardUnit(e.target.value as ArtboardUnit)}
                  className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                >
                  {(["Pixels", "Points", "Inches", "Millimeters", "Centimeters", "Picas"] as ArtboardUnit[]).map(
                    (u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    )
                  )}
                </select>
              </label>
              <label className="text-[10px] text-[var(--sm-muted)]">
                Placement
                <select
                  value={placementMode}
                  onChange={(e) => setPlacementMode(e.target.value as PlacementMode)}
                  className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                >
                  <option value="fit">Fit</option>
                  <option value="fill">Fill</option>
                  <option value="center">Center</option>
                </select>
              </label>
              <label className="text-[10px] text-[var(--sm-muted)]">
                Action / Trace
                <select
                  value={vcWorkflow}
                  onChange={(e) => setVcWorkflow(e.target.value as BatchWorkflowKind)}
                  className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                >
                  <option value="image_trace_expand">Image Trace &amp; Expand</option>
                  <option value="image_trace">Image Trace (Live)</option>
                  <option value="expand_artwork">Expand Artwork</option>
                  <option value="saved_action">Saved .vcactions</option>
                </select>
              </label>
              <div className="text-[10px] text-[var(--sm-muted)] col-span-2 sm:col-span-3 lg:col-span-1">
                <span>Outputs (EPS/JPG/SVG)</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(["eps", "jpg", "svg", "pdf", "png", "webp"] as BatchExportFormat[]).map((fmt) => {
                    const active = selectedFormats.has(fmt);
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() =>
                          setSelectedFormats((prev) => {
                            const next = new Set(prev);
                            if (next.has(fmt)) {
                              if (next.size > 1) next.delete(fmt);
                            } else {
                              next.add(fmt);
                            }
                            return next;
                          })
                        }
                        className={`px-1.5 py-0.5 rounded border text-[10px] uppercase cursor-pointer ${
                          active
                            ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-200"
                            : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)]"
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] text-cyan-300 font-medium">
                Preset: A4 ({artboardWidth} × {artboardHeight} {artboardUnit})
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--sm-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={preserveBaseName}
                  onChange={(e) => setPreserveBaseName(e.target.checked)}
                />
                Preserve exact base filename
              </label>
            </div>

            {(selectedFormats.has("jpg") || selectedFormats.has("png") || selectedFormats.has("webp")) && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-[var(--sm-border)]">
                <label className="text-[10px] text-[var(--sm-muted)]">
                  Raster Sizing
                  <select
                    value={rasterSizingMode}
                    onChange={(e) =>
                      setRasterSizingMode(e.target.value === "resolution" ? "resolution" : "dimensions")
                    }
                    className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                  >
                    <option value="dimensions">Pixels</option>
                    <option value="resolution">PPI</option>
                  </select>
                </label>
                {rasterSizingMode === "dimensions" ? (
                  <>
                    <label className="text-[10px] text-[var(--sm-muted)]">
                      Max W (px)
                      <input
                        type="number"
                        value={rasterWidth}
                        onChange={(e) => setRasterWidth(e.target.value)}
                        className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="text-[10px] text-[var(--sm-muted)]">
                      Max H (px)
                      <input
                        type="number"
                        value={rasterHeight}
                        onChange={(e) => setRasterHeight(e.target.value)}
                        className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                      />
                    </label>
                  </>
                ) : (
                  <label className="text-[10px] text-[var(--sm-muted)]">
                    PPI
                    <input
                      type="number"
                      value={rasterPpi}
                      onChange={(e) => setRasterPpi(e.target.value)}
                      className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                    />
                  </label>
                )}
                <label className="text-[10px] text-[var(--sm-muted)]">
                  Quality
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={rasterQuality}
                    onChange={(e) => setRasterQuality(e.target.value)}
                    className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                  />
                </label>
                <label className="text-[10px] text-[var(--sm-muted)]">
                  Background
                  <select
                    value={rasterBg}
                    onChange={(e) => setRasterBg(e.target.value as "transparent" | "white" | "black")}
                    className="w-full mt-0.5 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                  >
                    <option value="white">White</option>
                    <option value="transparent">Transparent</option>
                    <option value="black">Black</option>
                  </select>
                </label>
              </div>
            )}

            {actionSets.length > 0 && (
              <div className="rounded-lg border border-violet-400/25 bg-violet-500/5 p-2 space-y-1">
                <div className="text-[10px] font-semibold text-violet-200">
                  Saved VectorCraft Actions ({actionSets.reduce((n, s) => n + s.actions.length, 0)})
                </div>
                <div className="flex flex-wrap gap-1">
                  {actionSets.flatMap((set) =>
                    set.actions.map((act) => {
                      const active =
                        vcWorkflow === "saved_action" &&
                        selectedActionSetId === set.id &&
                        selectedActionName === act.name;
                      return (
                        <button
                          key={`${set.id}:${act.name}`}
                          type="button"
                          onClick={() => {
                            setVcWorkflow("saved_action");
                            setSelectedActionSetId(set.id);
                            setSelectedActionName(act.name);
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] border transition cursor-pointer ${
                            active
                              ? "bg-violet-500 text-white border-violet-300"
                              : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)] hover:text-white"
                          }`}
                        >
                          {act.name}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {(vcWorkflow === "image_trace_expand" || vcWorkflow === "image_trace") && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[11px] text-[var(--sm-muted)]">Trace Preset:</span>
                <select
                  value={tracePreset}
                  onChange={(e) => setTracePreset(e.target.value)}
                  className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                >
                  {TRACE_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {vcWorkflow === "saved_action" && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {actionSets.length === 0 ? (
                  <span className="text-[11px] text-amber-200">
                    No saved action sets found. Sync or import a .vcactions set in VectorCraft Batch Studio first.
                  </span>
                ) : (
                  <>
                    <select
                      value={selectedActionSetId}
                      onChange={(e) => {
                        const s = actionSets.find((x) => x.id === e.target.value);
                        setSelectedActionSetId(e.target.value);
                        setSelectedActionName(s?.actions[0]?.name || "");
                      }}
                      className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                    >
                      {actionSets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={selectedActionName}
                      onChange={(e) => setSelectedActionName(e.target.value)}
                      className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1 text-xs"
                    >
                      {(actionSets.find((x) => x.id === selectedActionSetId)?.actions || []).map((a) => (
                        <option key={a.name} value={a.name}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          handleIntakeFiles(e.dataTransfer.files);
        }}
        className={`relative overflow-hidden sm-holo-panel rounded-2xl border-2 border-dashed p-10 text-center transition-all ${
          dragActive
            ? "border-[var(--sm-cyan)] scale-[1.01] shadow-[0_0_40px_rgba(34,211,238,0.28)]"
            : "border-violet-500/35"
        }`}
      >
        {(dragActive || running) && <div className="sm-scan-beam" />}
        <div className="relative w-28 h-24 mx-auto mb-2">
          <GlbModelStage
            modelUrl="/models/dashboard/upload-activity.glb"
            className="w-full h-24"
            cameraZ={3.4}
            fallbackLabel="Upload 3D"
          />
        </div>
        <h2 className="text-lg font-semibold tracking-tight">
          Drop single, batch, or .zip stock files
        </h2>
        <p className="text-xs text-[var(--sm-muted)] mt-1 mb-4 max-w-xl mx-auto">
          JPEG, PNG, WebP, SVG, EPS, PDF/AI, or safe .zip archives (up to 50 MB). Selected workflow runs automatically step-by-step on drop.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <label className="px-5 py-2.5 rounded-xl text-xs sm-btn-primary cursor-pointer">
            {running ? "Processing Workflow..." : "Choose Files or ZIP"}
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                handleIntakeFiles(e.currentTarget.files);
                e.currentTarget.value = "";
              }}
            />
          </label>
          {intent === "upload_only" && (
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={autoAnalyzeUploadOnly}
                onChange={(e) => setAutoAnalyzeUploadOnly(e.target.checked)}
              />
              Auto-run technical inspection after upload
            </label>
          )}
        </div>
      </div>

      {/* 3. Live Step-by-Step Progress Queue */}
      {queue.length > 0 && (
        <div className="rounded-2xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--sm-muted)]">
                Workflow Execution Queue ({completedCount}/{queue.length} completed)
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {running && (
                <>
                  <button
                    type="button"
                    onClick={() => setPaused((p) => !p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                  >
                    {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    {paused ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cancelledRef.current = true;
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-red-500/20 border border-red-400/40 text-red-200 cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    Cancel
                  </button>
                </>
              )}
              {failedCount > 0 && !running && (
                <button
                  type="button"
                  onClick={() =>
                    void processQueueItems(queue.filter((q) => q.status === "failed" || q.status === "cancelled"))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry Failed ({failedCount})
                </button>
              )}
              {!running && (
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-[var(--sm-muted)] hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="h-1.5 rounded-full bg-[var(--sm-elevated)] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="space-y-2.5">
            {queue.map((item) => (
              <div
                key={item.queueId}
                className="rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)]/60 p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {item.status === "running" && (
                      <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
                    )}
                    {item.status === "completed" && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    {item.status === "failed" && (
                      <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    )}
                    <span className="font-semibold truncate">{item.filename}</span>
                    <span className="text-[11px] text-[var(--sm-muted)]">
                      ({(item.sizeBytes / 1024).toFixed(1)} KB)
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.readinessBadge && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          item.readinessBadge === "pass"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : item.readinessBadge === "warning"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-red-500/20 text-red-300"
                        }`}
                      >
                        {item.readinessBadge.replace("_", " ")}
                      </span>
                    )}
                    {(item.status === "failed" || item.status === "cancelled") && !running && (
                      <button
                        type="button"
                        onClick={() => void processQueueItems([item])}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Retry
                      </button>
                    )}
                    {(item.vectorAssetId || item.assetId) && (
                      <button
                        type="button"
                        onClick={() => onOpenInspector(item.vectorAssetId || item.assetId!)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30 cursor-pointer"
                      >
                        <FileSearch className="w-3 h-3" />
                        Inspect
                      </button>
                    )}
                    {item.status === "completed" &&
                      (item.intent === "metadata_only" || item.intent === "vectorize_metadata") && (
                        <button
                          type="button"
                          onClick={() => onNavigate("exports")}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                        >
                          Export <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                  </div>
                </div>

                {/* Step-by-Step Pill Tracker */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.steps.map((s, idx) => (
                    <span
                      key={s.label}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                        s.status === "done"
                          ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                          : s.status === "active"
                          ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200 animate-pulse"
                          : s.status === "failed"
                          ? "bg-red-500/15 border-red-400/40 text-red-300"
                          : "bg-slate-900/50 border-white/10 text-slate-400"
                      }`}
                    >
                      Step {idx + 1}/{item.steps.length}: {s.label}
                    </span>
                  ))}
                </div>

                {item.reportSummary && (
                  <p className="text-[11px] text-cyan-200">{item.reportSummary}</p>
                )}
                {item.error && <p className="text-[11px] text-red-300">{item.error}</p>}
                {item.warnings?.map((w, wi) => (
                  <p key={wi} className="text-[11px] text-amber-300">
                    {w}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Hidden/compact VectorCraft WASM engine iframe mounted only when Option 2 is used */}
      {needsVectorCraft && (
        <iframe
          ref={frameRef}
          src="/vectorcraft/index.html"
          title="VectorCraft Background Engine"
          className="w-0 h-0 border-0 opacity-0 pointer-events-none absolute"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function IntentCard({
  active,
  onClick,
  icon,
  title,
  stepsText,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  stepsText: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left rounded-xl p-3 border transition cursor-pointer space-y-1 ${
        active
          ? "border-cyan-400/60 bg-indigo-500/15 shadow-[0_0_24px_rgba(34,211,238,0.18)]"
          : "border-[var(--sm-border)] bg-[var(--sm-elevated)]/60 hover:border-violet-400/40"
      }`}
    >
      <div className="flex items-center gap-2 font-semibold text-xs">
        {icon}
        <span>{title}</span>
      </div>
      <div className="text-[11px] text-[var(--sm-muted)] leading-relaxed">{stepsText}</div>
    </button>
  );
}
