"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleDot,
  ExternalLink,
  FileImage,
  FolderOpen,
  Layers,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Save,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { AssetRecord } from "@/lib/types";
import {
  createRasterExportRequest,
  readVectorCraftArtboardSize,
  type RasterExportFormat,
  type RasterSizingMode,
} from "@/lib/vectorcraft-export";
import { parseVcActionsText, type LiveOption2Job } from "@/lib/vectorcraft-batch";
import {
  bytesToBase64,
  extractVcActionsFromEditor,
  prepareVectorCraftActionSetForPlayback,
  runVectorCraftDocumentPipeline,
} from "@/lib/vectorcraft-runner";
import { VectorCraftBatchPanel } from "./VectorCraftBatchPanel";

type ExportFormat = "svg" | "pdf" | "eps" | RasterExportFormat;

interface VectorCraftApi {
  openFile(filename: string, bytes: Uint8Array): boolean;
  execute(command: string, params?: Record<string, unknown>): Promise<unknown>;
  captureDownloads(enabled: boolean): void;
  files(): Array<{ path: string; size: number }>;
  readFile(filename: string): Uint8Array;
  inspect(): Promise<unknown>;
}

declare global {
  interface Window {
    vectorcraft?: VectorCraftApi;
  }
}

interface ProjectSummary {
  id: string;
  name: string;
  latestRevision: {
    id: string;
    revisionNumber: number;
    filename: string;
    fileSizeBytes: number;
    createdAt: string;
  } | null;
}

interface SavedVectorCraftActionSet {
  id: string;
  name: string;
  actions: Array<{ name: string; stepCount: number }>;
  rawVcactions: string;
}

interface ExportResult {
  dataBase64?: string;
  name?: string;
  warnings?: string[];
}

interface ExportForScreensResult {
  files?: Array<{ name?: string; dataBase64?: string }>;
  warnings?: string[];
}

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SUPPORTED_EXPORTS: ExportFormat[] = ["svg", "pdf", "eps", "png", "jpg", "webp"];
const EMPTY_USER_ACTION_SET = JSON.stringify({
  format: "vcactions",
  version: 1,
  name: "StockMind Actions",
  actions: [],
});

function getEditorApi(frame: HTMLIFrameElement | null): VectorCraftApi | null {
  try {
    return frame?.contentWindow?.vectorcraft || null;
  } catch {
    return null;
  }
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim()
  ) {
    return error.message;
  }
  return fallback;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function extensionless(filename: string): string {
  return filename.replace(/\.[^.]+$/, "") || "vectorcraft-artwork";
}

function isRasterExportFormat(format: ExportFormat): format is RasterExportFormat {
  return format === "png" || format === "jpg" || format === "webp";
}

export function VectorCraftStudio({
  assets,
  selectedAssetId,
  onSelectAsset,
  onOpenInspector,
  onBackToLibrary,
  onRefreshAssets,
  liveJob,
  onClearLiveJob,
}: {
  assets: AssetRecord[];
  selectedAssetId: string | null;
  onSelectAsset: (assetId: string) => void;
  onOpenInspector: (assetId: string) => void;
  onBackToLibrary: () => void;
  onRefreshAssets?: () => void;
  liveJob?: LiveOption2Job | null;
  onClearLiveJob?: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [editorReady, setEditorReady] = useState(false);
  const [editorFailed, setEditorFailed] = useState(false);
  const [editorReloadKey, setEditorReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [format, setFormat] = useState<ExportFormat>("svg");
  const [artboard, setArtboard] = useState("0");
  const [sizingMode, setSizingMode] = useState<RasterSizingMode>("dimensions");
  const [width, setWidth] = useState("4000");
  const [height, setHeight] = useState("5350");
  const [ppi, setPpi] = useState("300");
  const [quality, setQuality] = useState("90");
  const [background, setBackground] = useState<"transparent" | "white" | "black">("transparent");
  const [savedAssetId, setSavedAssetId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<"single" | "batch">("single");
  const getApiCallback = useCallback(() => getEditorApi(frameRef.current), []);

  // Action Tool state
  const [actionNameInput, setActionNameInput] = useState("");
  const [recordingAction, setRecordingAction] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [savedActionSets, setSavedActionSets] = useState<SavedVectorCraftActionSet[]>([]);
  const [selectedSavedAction, setSelectedSavedAction] = useState<{
    setId: string;
    name: string;
  } | null>(null);
  const [savedActionsLoading, setSavedActionsLoading] = useState(false);
  const [savedActionsLoaded, setSavedActionsLoaded] = useState(false);
  const [editorActionsReady, setEditorActionsReady] = useState(false);
  const defaultPresetAppliedRef = useRef(false);

  const loadSavedActionSets = useCallback(
    async (preferred?: { setId: string; name: string }) => {
      setSavedActionsLoading(true);
      try {
        const response = await fetch("/api/vectorcraft/actions", { cache: "no-store" });
        const data = (await response.json()) as {
          actionSets?: SavedVectorCraftActionSet[];
          error?: string;
        };
        if (!response.ok) {
          throw new Error(data.error || "Could not load saved VectorCraft actions.");
        }

        const sets = data.actionSets || [];
        setSavedActionSets(sets);
        setSelectedSavedAction((current) => {
          const set =
            sets.find((item) => item.id === preferred?.setId) ||
            sets.find((item) => item.id === current?.setId) ||
            sets[0];
          if (!set) return null;

          const name =
            set.actions.find((action) => action.name === preferred?.name)?.name ||
            set.actions.find((action) => action.name === current?.name)?.name ||
            set.actions[0]?.name;
          return name ? { setId: set.id, name } : null;
        });
        return sets;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load saved VectorCraft actions.");
        return null;
      } finally {
        setSavedActionsLoading(false);
        setSavedActionsLoaded(true);
      }
    },
    []
  );

  const replaceEditorActionSet = useCallback(
    async (rawVcactions?: string) => {
      const api = getApiCallback();
      if (!api) throw new Error("VectorCraft editor is not ready yet.");
      await api.execute("ui.actionSet.replace", {
        data: rawVcactions
          ? prepareVectorCraftActionSetForPlayback(rawVcactions)
          : EMPTY_USER_ACTION_SET,
      });
    },
    [getApiCallback]
  );

  useEffect(() => {
    void loadSavedActionSets();
  }, [loadSavedActionSets]);

  // Live Option 2 workflow runner state
  const [liveStatuses, setLiveStatuses] = useState<
    Array<{
      assetId: string;
      filename: string;
      status: "queued" | "vectorizing" | "saving" | "metadata" | "completed" | "failed" | "cancelled";
      detail: string;
      savedIds: string[];
      error?: string;
    }>
  >([]);
  const [liveRunning, setLiveRunning] = useState(false);
  const [livePaused, setLivePaused] = useState(false);
  const [liveStage, setLiveStage] = useState<"vectorizing" | "metadata" | "inspect">("vectorizing");
  const [liveMetadataRows, setLiveMetadataRows] = useState<
    Array<{
      sourceAssetId: string;
      assetId: string;
      filename: string;
      status: "pending" | "generating" | "done" | "failed";
      title?: string;
      category?: string | null;
      keywords?: string[];
      error?: string;
    }>
  >([]);
  const [liveInspectRows, setLiveInspectRows] = useState<
    Array<{
      sourceAssetId: string;
      sourceFilename: string;
      assetId: string;
      filename: string;
      formatExt: string;
      overallStatus: "pending" | "pass" | "warning" | "needs_fix" | "failed";
      findings: Array<{ title: string; severity: string; explanation: string }>;
      fixing?: boolean;
      fixNote?: string;
    }>
  >([]);
  const livePausedRef = useRef(false);
  const liveCancelledRef = useRef(false);
  const startedLiveJobIdRef = useRef<string | null>(null);
  const liveStatusesRef = useRef(liveStatuses);
  const onRefreshAssetsRef = useRef(onRefreshAssets);
  livePausedRef.current = livePaused;
  liveStatusesRef.current = liveStatuses;
  onRefreshAssetsRef.current = onRefreshAssets;

  const selectedAsset =
    assets.find((asset) => asset.id === selectedAssetId) || null;
  const isRaster = isRasterExportFormat(format);
  const supportsQuality = format === "jpg" || format === "webp";

  useEffect(() => {
    let attempts = 0;
    setEditorActionsReady(false);
    const timer = window.setInterval(() => {
      attempts += 1;
      if (getEditorApi(frameRef.current)) {
        setEditorReady(true);
        setEditorFailed(false);
        window.clearInterval(timer);
      } else if (attempts >= 180) {
        setEditorFailed(true);
        window.clearInterval(timer);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [editorReloadKey]);

  useEffect(() => {
    if (!editorReady || !savedActionsLoaded || editorActionsReady) return;
    let active = true;
    const selectedSet =
      savedActionSets.find((set) => set.id === selectedSavedAction?.setId) ||
      savedActionSets[0];
    void replaceEditorActionSet(selectedSet?.rawVcactions)
      .then(() => {
        if (active) {
          const actionName = selectedSavedAction?.name || selectedSet?.actions[0]?.name;
          if (actionName) setActionNameInput((current) => current || actionName);
          setEditorActionsReady(true);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not prepare VectorCraft actions.");
        }
      });
    return () => {
      active = false;
    };
  }, [
    editorReady,
    savedActionsLoaded,
    editorActionsReady,
    savedActionSets,
    selectedSavedAction,
    actionNameInput,
    replaceEditorActionSet,
  ]);

  // Apply default A4 (4000 x 5350 px) artboard & preset inside VectorCraft when editor boots
  useEffect(() => {
    if (!editorReady || defaultPresetAppliedRef.current) return;
    const api = getEditorApi(frameRef.current);
    if (!api) return;
    defaultPresetAppliedRef.current = true;
    if (liveJob) return;
    void (async () => {
      try {
        await api.execute("file.new", {
          name: "A4",
          width: 4000,
          height: 5350,
          units: "Pixels",
        });
        await api.execute("file.newPresets.save", { name: "A4 (4000 x 5350 px)" });
      } catch {
        // Preset may already exist or New Document already opened
      }
    })();
  }, [editorReady, liveJob]);

  // Execute live Option 2 workflow directly on the visible VectorCraft canvas
  const executeLiveOption2 = useCallback(
    async (job: LiveOption2Job, onlyFailed = false) => {
      const api = getEditorApi(frameRef.current);
      if (!api) return;

      liveCancelledRef.current = false;
      setLivePaused(false);
      setLiveRunning(true);
      setLiveStage("vectorizing");
      setStudioMode("single");

      const currentMap = new Map(liveStatusesRef.current.map((s) => [s.assetId, s]));
      const targets = onlyFailed
        ? job.items.filter((it) => {
            const st = currentMap.get(it.assetId)?.status;
            return st === "failed" || st === "cancelled";
          })
        : job.items;

      const patchStatus = (
        assetId: string,
        patch: Partial<(typeof liveStatuses)[number]>
      ) => {
        setLiveStatuses((prev) =>
          prev.map((row) => (row.assetId === assetId ? { ...row, ...patch } : row))
        );
      };

      const allSavedOutputs: Array<{
        sourceAssetId: string;
        sourceFilename: string;
        assetId: string;
        filename: string;
      }> = [];

      try {
        // STAGE 1: Vectorize & Save all files live on VectorCraft canvas
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        while (livePausedRef.current && !liveCancelledRef.current) {
          await new Promise((r) => setTimeout(r, 250));
        }
        if (liveCancelledRef.current) {
          patchStatus(item.assetId, { status: "cancelled", detail: "Cancelled by user" });
          continue;
        }

        try {
          patchStatus(item.assetId, {
            status: "vectorizing",
            detail: "Fetching source & vectorizing live on canvas…",
            error: undefined,
          });
          const srcRes = await fetch(`/api/assets/${item.assetId}/file?variant=original`, {
            cache: "no-store",
          });
          if (!srcRes.ok) throw new Error("Failed to read uploaded source file.");
          const srcBytes = new Uint8Array(await srcRes.arrayBuffer());

          const outputs = await runVectorCraftDocumentPipeline({
            api,
            filename: item.filename,
            sourceBytes: srcBytes,
            artboardWidth: job.artboardWidth,
            artboardHeight: job.artboardHeight,
            artboardUnit: job.artboardUnit,
            placementMode: job.placementMode,
            workflowKind: job.workflowKind,
            tracePreset: job.tracePreset,
            savedActionSet: job.savedActionSet,
            savedActionName: job.savedActionName,
            skipActionSetLoad: i > 0,
            keepDocumentOpen: i === targets.length - 1,
            preserveBaseName: job.preserveBaseName,
            formats: job.formats,
            rasterOptions: job.rasterOptions || {
              sizingMode: "dimensions",
              width: job.artboardWidth,
              height: job.artboardHeight,
              ppi: 300,
              quality: 92,
              background: "white",
            },
            onStage: (stage) => patchStatus(item.assetId, { detail: stage }),
          });

          patchStatus(item.assetId, {
            status: "saving",
            detail: `Saving ${outputs.map((o) => o.filename).join(", ")}…`,
          });

          const savedIds: string[] = [];
          const savedNames: string[] = [];
          for (const out of outputs) {
            const verForm = new FormData();
            verForm.set("file", new File([toArrayBuffer(out.bytes)], out.filename));
            const verRes = await fetch(`/api/assets/${item.assetId}/vectorcraft/versions`, {
              method: "POST",
              body: verForm,
            });
            const verData = (await verRes.json()) as {
              asset?: { id: string; originalFilename: string };
              error?: string;
            };
            if (!verRes.ok || !verData.asset) {
              throw new Error(verData.error || `Could not save ${out.filename}`);
            }
            savedIds.push(verData.asset.id);
            savedNames.push(verData.asset.originalFilename);
            allSavedOutputs.push({
              sourceAssetId: item.assetId,
              sourceFilename: item.filename,
              assetId: verData.asset.id,
              filename: verData.asset.originalFilename,
            });
          }

          patchStatus(item.assetId, {
            status: "metadata",
            detail: `Vectorized & saved (${savedNames.join(", ")}). Waiting for Stage 2 Metadata…`,
            savedIds,
          });
        } catch (err) {
          patchStatus(item.assetId, {
            status: "failed",
            detail: "Failed",
            error: err instanceof Error ? err.message : "Live step failed.",
          });
        }
      }

      // STAGE 2: Dedicated Dynamic Live Metadata Generation (NO Description)
      if (!liveCancelledRef.current && allSavedOutputs.length > 0) {
        setLiveStage("metadata");
        setLiveMetadataRows(
          allSavedOutputs.map((o) => ({
            sourceAssetId: o.sourceAssetId,
            assetId: o.assetId,
            filename: o.filename,
            status: "pending",
          }))
        );

        for (const out of allSavedOutputs) {
          if (liveCancelledRef.current) break;
          setLiveMetadataRows((prev) =>
            prev.map((r) => (r.assetId === out.assetId ? { ...r, status: "generating" } : r))
          );
          try {
            const mRes = await fetch(`/api/assets/${out.assetId}/metadata`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "generate",
                marketplaceId: job.marketplaceId,
                language: job.language,
                omitDescription: job.omitDescription ?? true,
              }),
            });
            const mData = (await mRes.json()) as {
              title?: string;
              category?: string | null;
              keywords?: string[];
              error?: string;
            };
            if (!mRes.ok) throw new Error(mData.error || "Groq metadata failed");
            setLiveMetadataRows((prev) =>
              prev.map((r) =>
                r.assetId === out.assetId
                  ? {
                      ...r,
                      status: "done",
                      title: mData.title,
                      category: mData.category,
                      keywords: mData.keywords || [],
                    }
                  : r
              )
            );
            patchStatus(out.sourceAssetId, {
              status: "completed",
              detail: `SEO Ready: ${mData.title || out.filename} (${mData.keywords?.length || 0} kw)`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Metadata failed";
            setLiveMetadataRows((prev) =>
              prev.map((r) =>
                r.assetId === out.assetId ? { ...r, status: "failed", error: msg } : r
              )
            );
          }
        }
      }

      // STAGE 3: Vector File Readiness & Marketplace Inspection
      if (!liveCancelledRef.current && allSavedOutputs.length > 0) {
        setLiveStage("inspect");
        setLiveInspectRows(
          allSavedOutputs.map((o) => ({
            sourceAssetId: o.sourceAssetId,
            sourceFilename: o.sourceFilename,
            assetId: o.assetId,
            filename: o.filename,
            formatExt: (o.filename.split(".").pop() || "").toUpperCase(),
            overallStatus: "pending",
            findings: [],
          }))
        );

        for (const out of allSavedOutputs) {
          if (liveCancelledRef.current) break;
          try {
            const aRes = await fetch(`/api/assets/${out.assetId}/analyze`, { method: "POST" });
            const aData = (await aRes.json()) as {
              overallStatus?: "pass" | "warning" | "needs_fix";
              findings?: Array<{ title: string; severity: string; explanation: string }>;
            };
            setLiveInspectRows((prev) =>
              prev.map((r) =>
                r.assetId === out.assetId
                  ? {
                      ...r,
                      overallStatus: aData.overallStatus || "pass",
                      findings: aData.findings || [],
                    }
                  : r
              )
            );
          } catch {
            setLiveInspectRows((prev) =>
              prev.map((r) =>
                r.assetId === out.assetId ? { ...r, overallStatus: "failed" } : r
              )
            );
          }
        }
      }

      } finally {
        setLiveRunning(false);
        onRefreshAssetsRef.current?.();
      }
    },
    []
  );

  async function autoFixInspectRow(assetId: string) {
    if (!liveJob) return;
    setLiveInspectRows((prev) =>
      prev.map((r) => (r.assetId === assetId ? { ...r, fixing: true, fixNote: undefined } : r))
    );
    try {
      const res = await fetch(`/api/assets/${assetId}/autofix`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketplaceId: liveJob.marketplaceId }),
      });
      const data = (await res.json()) as { resolutionSummary?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "Auto-fix failed.");
      setLiveInspectRows((prev) =>
        prev.map((r) =>
          r.assetId === assetId
            ? { ...r, fixing: false, fixNote: data.resolutionSummary || "Fixed via Groq." }
            : r
        )
      );
    } catch (err) {
      setLiveInspectRows((prev) =>
        prev.map((r) =>
          r.assetId === assetId
            ? {
                ...r,
                fixing: false,
                fixNote: err instanceof Error ? err.message : "Groq auto-fix failed.",
              }
            : r
        )
      );
    }
  }

  async function reVectorizeSourceAndDeleteOld(sourceAssetId: string) {
    if (!liveJob) return;
    const oldOutputs = liveInspectRows.filter((r) => r.sourceAssetId === sourceAssetId);
    for (const old of oldOutputs) {
      try {
        await fetch(`/api/assets/${old.assetId}`, { method: "DELETE" });
      } catch {
        // continue deleting others
      }
    }
    const sourceItem = liveJob.items.find((it) => it.assetId === sourceAssetId);
    if (!sourceItem) return;
    const singleJob: LiveOption2Job = {
      ...liveJob,
      jobId: crypto.randomUUID(),
      items: [sourceItem],
    };
    await executeLiveOption2(singleJob, false);
  }

  useEffect(() => {
    if (!liveJob || !editorReady) return;
    if (startedLiveJobIdRef.current === liveJob.jobId) return;
    setWidth(String(liveJob.artboardWidth || 4000));
    setHeight(String(liveJob.artboardHeight || 5350));
    setLiveStatuses(
      liveJob.items.map((it) => ({
        assetId: it.assetId,
        filename: it.filename,
        status: "queued",
        detail: "Queued for live VectorCraft processing…",
        savedIds: [],
      }))
    );
    const timer = window.setTimeout(() => {
      if (startedLiveJobIdRef.current === liveJob.jobId) return;
      startedLiveJobIdRef.current = liveJob.jobId;
      void executeLiveOption2(liveJob, false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [liveJob, editorReady, executeLiveOption2]);

  async function startRecordingAction() {
    const api = getEditorApi(frameRef.current);
    if (!api) return;
    const name = actionNameInput.trim();
    if (!name) {
      setError("Enter an action name before recording.");
      return;
    }
    setActionBusy(true);
    setError(null);
    try {
      try {
        await api.execute("ui.action.new", { set: 0, name });
      } catch (newActionError) {
        try {
          await api.execute("ui.action.record", { set: 0 });
        } catch (recordError) {
          throw new Error(
            `Could not start action recording. New Action: ${getErrorMessage(newActionError, "unknown error")}. Fallback: ${getErrorMessage(recordError, "unknown error")}`
          );
        }
      }
      setRecordingAction(true);
      setNotice(`Recording "${name}" in VectorCraft. Perform your steps (e.g. Image Trace, Expand), then click Stop & Save.`);
    } catch (err) {
      setError(getErrorMessage(err, "Could not start VectorCraft action recording."));
    } finally {
      setActionBusy(false);
    }
  }

  async function stopAndSaveAction() {
    const api = getEditorApi(frameRef.current);
    if (!api) return;
    setActionBusy(true);
    setError(null);
    try {
      await api.execute("ui.action.stop");
      setRecordingAction(false);
      const extracted = await extractVcActionsFromEditor(api);
      if (extracted) {
        const parsed = parseVcActionsText(extracted.rawText, "VectorCraft Actions");
        const res = await fetch("/api/vectorcraft/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rawVcactions: extracted.rawText,
            setName: parsed.setName,
            source: "editor_sync",
          }),
        });
        const data = (await res.json()) as {
          actionSet?: SavedVectorCraftActionSet;
          error?: string;
        };
        if (!res.ok || !data.actionSet) {
          throw new Error(data.error || "Could not save the VectorCraft action set.");
        }
        const lastRecorded = parsed.actions[parsed.actions.length - 1]?.name;
        if (lastRecorded) {
          setActionNameInput(lastRecorded);
          await loadSavedActionSets({ setId: data.actionSet.id, name: lastRecorded });
        }
        setNotice(`Stopped recording & synced "${parsed.setName}" (${parsed.actions.length} action(s)) to StockMind.`);
        return;
      }
      setNotice("Stopped recording in VectorCraft Actions panel. If not auto-synced, export .vcactions from VectorCraft and import it in Batch Studio.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop/save VectorCraft action.");
    } finally {
      setActionBusy(false);
    }
  }

  async function playActionLive() {
    const api = getEditorApi(frameRef.current);
    if (!api) return;
    const name = actionNameInput.trim();
    if (!name) {
      setError("Enter the action name to play.");
      return;
    }
    const selectedSet = selectedSavedAction
      ? savedActionSets.find((set) => set.id === selectedSavedAction.setId)
      : null;
    const savedAction =
      selectedSet && selectedSavedAction?.name === name
        ? selectedSet.actions.find((action) => action.name === name)
        : null;
    setActionBusy(true);
    setError(null);
    try {
      if (savedAction && selectedSet) {
        await replaceEditorActionSet(selectedSet.rawVcactions);
      }
      try {
        await api.execute("select.all");
      } catch {
        // Ignore if canvas is empty
      }
      if (savedAction && selectedSet) {
        try {
          await api.execute("ui.action.play", { action: name, set: selectedSet.name });
        } catch {
          await api.execute("ui.action.play", { action: name });
        }
      } else {
        await api.execute("ui.action.play", { action: name });
      }
      setNotice(`Played VectorCraft action "${name}" on active document.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not play action "${name}".`);
    } finally {
      setActionBusy(false);
    }
  }

  async function deleteSavedAction() {
    const selectedSet = savedActionSets.find(
      (set) => set.id === selectedSavedAction?.setId
    );
    const actionName = selectedSavedAction?.name;
    if (!selectedSet || !actionName) return;
    if (!window.confirm(`Delete "${actionName}" from saved actions and its .vcactions file?`)) {
      return;
    }

    setActionBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/vectorcraft/actions?id=${encodeURIComponent(selectedSet.id)}&actionName=${encodeURIComponent(actionName)}`,
        { method: "DELETE" }
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error || "Could not delete the saved action.");
      }

      const remainingSets = await loadSavedActionSets();
      const nextSet =
        remainingSets?.find((set) => set.id === selectedSet.id) ||
        remainingSets?.[0];
      await replaceEditorActionSet(nextSet?.rawVcactions);
      setActionNameInput(nextSet?.actions[0]?.name || "");
      setEditorActionsReady(true);
      setNotice(`Deleted "${actionName}" from saved actions and its .vcactions file.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the saved action.");
    } finally {
      setActionBusy(false);
    }
  }

  const loadProjects = useCallback(async (assetId: string) => {
    const response = await fetch(`/api/assets/${assetId}/vectorcraft/projects`, {
      cache: "no-store",
    });
    const data = (await response.json()) as { projects?: ProjectSummary[]; error?: string };
    if (!response.ok) throw new Error(data.error || "Could not load saved projects.");
    setProjects(data.projects || []);
    setSelectedProjectId((current) =>
      (data.projects || []).some((project) => project.id === current)
        ? current
        : data.projects?.[0]?.id || ""
    );
  }, []);

  useEffect(() => {
    setProjects([]);
    setSelectedProjectId("");
    setSavedAssetId(null);
    setError(null);
    if (!selectedAssetId) return;
    void loadProjects(selectedAssetId).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Could not load saved projects.");
    });
  }, [selectedAssetId, loadProjects]);

  async function placeOrOpenInEditor(
    api: VectorCraftApi,
    filename: string,
    bytes: Uint8Array
  ): Promise<"placed" | "opened"> {
    try {
      const inspection = await api.execute("document.inspect");
      readVectorCraftArtboardSize(inspection, 0);
      await api.execute("file.place", {
        name: filename,
        dataBase64: bytesToBase64(bytes),
        link: false,
      });
      await api.execute("object.align", {
        horizontal: "center",
        vertical: "center",
        to: "artboard",
      });
      return "placed";
    } catch {
      if (!api.openFile(filename, bytes)) {
        throw new Error("VectorCraft did not accept the asset transfer.");
      }
      return "opened";
    }
  }

  async function importAsset() {
    if (!selectedAsset) {
      setError("Choose an Asset Library item to import.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/assets/${selectedAsset.id}/file?variant=original`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error || "Could not read the private source asset.");
      }
      if (Number(response.headers.get("content-length") || 0) > MAX_FILE_BYTES) {
        throw new Error("This asset exceeds VectorCraft Studio's 50 MB transfer limit.");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > MAX_FILE_BYTES) {
        throw new Error("This asset exceeds VectorCraft Studio's 50 MB transfer limit.");
      }
      const api = getEditorApi(frameRef.current);
      if (!api) throw new Error("VectorCraft is not ready yet.");
      const mode = await placeOrOpenInEditor(api, selectedAsset.originalFilename, bytes);
      setNotice(
        mode === "placed"
          ? `Placed ${selectedAsset.originalFilename} into the active VectorCraft artboard.`
          : `Opened ${selectedAsset.originalFilename} in VectorCraft.`
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Asset import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function importLocalFile(file?: File) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (file.size === 0) throw new Error("The selected file is empty.");
      if (file.size > MAX_FILE_BYTES) {
        throw new Error("Files larger than 50 MB cannot be transferred into this editor.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const api = getEditorApi(frameRef.current);
      if (!api) throw new Error("VectorCraft is not ready yet.");
      const mode = await placeOrOpenInEditor(api, file.name, bytes);
      setNotice(
        mode === "placed"
          ? `Placed ${file.name} into the active VectorCraft artboard.`
          : `Opened ${file.name} in VectorCraft. The editor will validate its format.`
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "File import failed.");
    } finally {
      if (uploadRef.current) uploadRef.current.value = "";
      setBusy(false);
    }
  }

  async function saveProject() {
    if (!selectedAsset) {
      setError("Select an Asset Library item to associate this project with.");
      return;
    }
    const api = getEditorApi(frameRef.current);
    if (!api) {
      setError("VectorCraft is not ready yet.");
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    api.captureDownloads(true);
    try {
      const raw = await api.execute("file.saveCopy", {
        format: "vectorcraft",
        compress: true,
        pdfCompatible: false,
      });
      const result = raw as ExportResult;
      if (!result || typeof result.dataBase64 !== "string") {
        throw new Error("VectorCraft did not return a native project file.");
      }
      const bytes = decodeBase64(result.dataBase64);
      if (bytes.byteLength > MAX_FILE_BYTES) {
        throw new Error("The project exceeds StockMind's 50 MB storage limit.");
      }

      const filename = `${extensionless(selectedAsset.originalFilename)}.vectorcraft`;
      const formData = new FormData();
      formData.set("file", new File([toArrayBuffer(bytes)], filename, { type: "application/octet-stream" }));
      formData.set("projectName", extensionless(selectedAsset.originalFilename));
      if (selectedProjectId) formData.set("projectId", selectedProjectId);

      const response = await fetch(`/api/assets/${selectedAsset.id}/vectorcraft/projects`, {
        method: "POST",
        body: formData,
      });
      const saved = (await response.json()) as {
        project?: ProjectSummary;
        revision?: { revisionNumber: number };
        duplicate?: boolean;
        error?: string;
      };
      if (!response.ok || !saved.project || !saved.revision) {
        throw new Error(saved.error || "Project could not be saved.");
      }
      setSelectedProjectId(saved.project.id);
      await loadProjects(selectedAsset.id);
      setNotice(
        saved.duplicate
          ? `This project is already saved as revision ${saved.revision.revisionNumber}.`
          : `Saved ${saved.project.name}, revision ${saved.revision.revisionNumber}, in private StockMind storage.`
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Project save failed.");
    } finally {
      api.captureDownloads(false);
      setBusy(false);
    }
  }

  async function reopenProject() {
    if (!selectedAsset || !selectedProjectId) return;
    const project = projects.find((item) => item.id === selectedProjectId);
    const revision = project?.latestRevision;
    if (!revision) {
      setError("The selected project has no saved revision.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/assets/${selectedAsset.id}/vectorcraft/projects/${project.id}/${revision.id}`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error || "Could not retrieve the saved project.");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const api = getEditorApi(frameRef.current);
      if (!api?.openFile(revision.filename, bytes)) {
        throw new Error("VectorCraft did not accept the saved project.");
      }
      setNotice(`Opened ${project.name}, revision ${revision.revisionNumber}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Project reopen failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveArtwork() {
    if (!selectedAsset) {
      setError("Select a StockMind asset before saving an edited artwork version.");
      return;
    }
    const parsedArtboard = Number(artboard);
    if (!Number.isInteger(parsedArtboard) || parsedArtboard < 0) {
      setError("Artboard index must be a non-negative integer.");
      return;
    }
    const api = getEditorApi(frameRef.current);
    if (!api) {
      setError("VectorCraft is not ready yet.");
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let dataBase64: string | undefined;
      let warnings: string[] | undefined;
      if (isRasterExportFormat(format)) {
        const artboardSize = readVectorCraftArtboardSize(
          await api.execute("document.inspect"),
          parsedArtboard
        );
        const request = createRasterExportRequest({
          artboardIndex: parsedArtboard,
          artboardSize,
          format,
          sizingMode,
          width: Number(width),
          height: Number(height),
          ppi: Number(ppi),
          quality: Number(quality),
          background,
        });
        const raw = await api.execute(request.command, request.params);
        const result = raw as ExportForScreensResult;
        if (result?.files?.length !== 1 || typeof result.files[0]?.dataBase64 !== "string") {
          throw new Error("VectorCraft did not return exactly one raster artwork file.");
        }
        dataBase64 = result.files[0].dataBase64;
        warnings = result.warnings;
      } else {
        const raw = await api.execute("document.export", {
          format,
          artboard: parsedArtboard,
          useArtboards: true,
        });
        const result = raw as ExportResult;
        dataBase64 = result?.dataBase64;
        warnings = result?.warnings;
      }
      if (typeof dataBase64 !== "string") {
        throw new Error("VectorCraft did not return the exported artwork.");
      }
      const bytes = decodeBase64(dataBase64);
      if (bytes.byteLength > MAX_FILE_BYTES) {
        throw new Error("The export exceeds StockMind's 50 MB storage limit.");
      }

      const filename = `${extensionless(selectedAsset.originalFilename)}-edited.${format}`;
      const formData = new FormData();
      formData.set("file", new File([toArrayBuffer(bytes)], filename));
      const response = await fetch(`/api/assets/${selectedAsset.id}/vectorcraft/versions`, {
        method: "POST",
        body: formData,
      });
      const saved = (await response.json()) as {
        asset?: AssetRecord;
        revisionNumber?: number;
        duplicate?: boolean;
        unchanged?: boolean;
        error?: string;
      };
      if (!response.ok || !saved.asset) {
        throw new Error(saved.error || "The artwork version could not be saved.");
      }
      setSavedAssetId(saved.asset.id);
      setNotice(
        saved.unchanged
          ? "The export matches the original asset; no duplicate version was created."
          : saved.duplicate
            ? `Matching artwork already exists in the library; linked as revision ${saved.revisionNumber}.`
            : `Saved artwork revision ${saved.revisionNumber} as ${saved.asset.originalFilename}.`
      );
      if (warnings?.length) {
        setNotice((current) => `${current || ""} VectorCraft warnings: ${warnings?.join("; ")}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Artwork export failed.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await frameRef.current?.requestFullscreen();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Fullscreen mode is unavailable.");
    }
  }

  return (
    <section className="space-y-4 sm-animate-in" aria-label="VectorCraft Studio">
      <header className="rounded-2xl border border-violet-400/20 bg-gradient-to-r from-slate-950 via-indigo-950/80 to-slate-950 p-4 shadow-xl shadow-violet-950/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToLibrary}
              className="rounded-lg border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-white/10"
              title="Back to Asset Library"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-white">VectorCraft Studio</h1>
                <span className="rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2 py-0.5 text-[10px] text-cyan-200">
                  Original Rust/WASM engine
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Private asset transfer · native project revisions · editor-native exports
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-white/15 bg-black/30 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setStudioMode("single")}
                className={`px-2.5 py-1.5 rounded-md font-medium transition cursor-pointer ${
                  studioMode === "single"
                    ? "bg-indigo-500 text-white"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                Single Editor
              </button>
              <button
                type="button"
                onClick={() => setStudioMode("batch")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium transition cursor-pointer ${
                  studioMode === "batch"
                    ? "bg-cyan-500 text-slate-950 font-semibold"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Batch Studio
              </button>
            </div>
            <a
              href="/vectorcraft/NOTICE"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-2 text-xs text-slate-300 hover:bg-white/5"
            >
              License notices <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              disabled={!editorReady || busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              Import file
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300/25 bg-violet-400/10 px-3 py-2 text-xs text-violet-100 hover:bg-violet-400/20"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Full screen
            </button>
            <input
              ref={uploadRef}
              type="file"
              className="hidden"
              onChange={(event) => void importLocalFile(event.currentTarget.files?.[0])}
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-[minmax(240px,1fr)_auto_minmax(240px,1fr)]">
          <div className="flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-black/20 p-2">
            <FileImage className="ml-1 h-4 w-4 shrink-0 text-cyan-300" />
            <select
              aria-label="StockMind source asset"
              value={selectedAssetId || ""}
              onChange={(event) => onSelectAsset(event.currentTarget.value)}
              className="min-w-0 flex-1 bg-transparent px-1 py-1 text-xs text-slate-100 outline-none"
            >
              <option value="" className="bg-slate-900">Select a private StockMind asset</option>
              {assets.map((asset) => (
                <option key={asset.id} value={asset.id} className="bg-slate-900">
                  {asset.originalFilename}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void importAsset()}
              disabled={!editorReady || !selectedAsset || busy}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-cyan-300 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-cyan-200 disabled:opacity-50"
            >
              <ArrowRight className="h-3 w-3" />
              Import asset
            </button>
          </div>

          <button
            type="button"
            onClick={() => void saveProject()}
            disabled={!editorReady || !selectedAsset || busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-violet-300/25 bg-violet-400/10 px-4 py-2 text-xs font-medium text-violet-100 hover:bg-violet-400/20 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Save native project
          </button>

          <div className="flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-black/20 p-2">
            <FolderOpen className="ml-1 h-4 w-4 shrink-0 text-violet-300" />
            <select
              aria-label="Saved VectorCraft project"
              value={selectedProjectId}
              onChange={(event) => setSelectedProjectId(event.currentTarget.value)}
              className="min-w-0 flex-1 bg-transparent px-1 py-1 text-xs text-slate-100 outline-none"
            >
              <option value="" className="bg-slate-900">No saved project selected</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id} className="bg-slate-900">
                  {project.name}
                  {project.latestRevision ? ` · rev ${project.latestRevision.revisionNumber}` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void reopenProject()}
              disabled={!editorReady || !selectedProjectId || busy}
              className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/5 disabled:opacity-50"
            >
              Reopen
            </button>
          </div>
        </div>
      </header>

      {(error || notice) && (
        <div
          role={error ? "alert" : "status"}
          className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs ${
            error
              ? "border-red-400/30 bg-red-500/10 text-red-200"
              : "border-cyan-300/20 bg-cyan-300/5 text-cyan-100"
          }`}
        >
          <span>{error || notice}</span>
          {error && (
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Live Option 2 Workflow Progress Banner */}
      {liveJob && liveStatuses.length > 0 && (
        <div className="rounded-2xl border border-cyan-400/35 bg-gradient-to-r from-indigo-950/75 via-slate-900/90 to-cyan-950/60 p-4 space-y-3 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-cyan-200 flex items-center gap-2">
                {liveRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                )}
                Live Option 2 Pipeline: Vectorize → Save ({liveJob.formats.map((f) => f.toUpperCase()).join("/")}) → SEO Metadata
              </h2>
              <p className="text-[11px] text-slate-300">
                Artboard: {liveJob.artboardWidth} × {liveJob.artboardHeight} {liveJob.artboardUnit} · Placement: {liveJob.placementMode}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {liveRunning ? (
                <>
                  <button
                    type="button"
                    onClick={() => setLivePaused((p) => !p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                  >
                    {livePaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    {livePaused ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      liveCancelledRef.current = true;
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-red-500/20 border border-red-400/40 text-red-200 cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  {liveStatuses.some((s) => s.status === "failed" || s.status === "cancelled") && (
                    <button
                      type="button"
                      onClick={() => void executeLiveOption2(liveJob, true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry Failed
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onClearLiveJob?.()}
                    className="px-2.5 py-1 rounded-lg text-xs bg-white/10 text-slate-200 hover:bg-white/20 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 3-Stage Stepper */}
          <div className="flex flex-wrap gap-2 text-[11px]">
            {(
              [
                { id: "vectorizing", label: "1. Live VectorCraft" },
                { id: "metadata", label: "2. Live Metadata (No Description)" },
                { id: "inspect", label: "3. Vector Readiness & Re-Vectorize" },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setLiveStage(st.id)}
                className={`px-3 py-1 rounded-lg border font-medium transition cursor-pointer ${
                  liveStage === st.id
                    ? "bg-cyan-500 text-slate-950 border-cyan-300"
                    : "bg-black/30 border-white/15 text-slate-300 hover:text-white"
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          {liveStage === "vectorizing" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {liveStatuses.map((st) => (
              <div
                key={st.assetId}
                className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white truncate">{st.filename}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                      st.status === "completed"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : st.status === "failed"
                        ? "bg-red-500/20 text-red-300"
                        : "bg-cyan-500/20 text-cyan-200"
                    }`}
                  >
                    {st.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300">{st.detail}</div>
                {st.error && <div className="text-[11px] text-red-300">{st.error}</div>}
                {st.savedIds[0] && (
                  <button
                    type="button"
                    onClick={() => onOpenInspector(st.savedIds[0])}
                    className="text-[11px] text-cyan-300 hover:underline cursor-pointer"
                  >
                    Inspect saved version →
                  </button>
                )}
              </div>
            ))}
          </div>
          )}

          {/* STAGE 2: Dedicated Dynamic Live Metadata Interface (NO Description) */}
          {liveStage === "metadata" && (
            <div className="space-y-2">
              <div className="text-[11px] text-cyan-200">
                Dynamic Live Metadata Generation (Title + Category + SEO Keywords · Description omitted)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                {liveMetadataRows.map((row) => (
                  <div
                    key={row.assetId}
                    className="rounded-xl border border-white/15 bg-black/40 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white truncate">{row.filename}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          row.status === "done"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : row.status === "failed"
                            ? "bg-red-500/20 text-red-300"
                            : "bg-cyan-500/20 text-cyan-200"
                        }`}
                      >
                        {row.status}
                      </span>
                    </div>
                    {row.title && (
                      <div className="text-[11px] text-slate-100">
                        <span className="text-slate-400">Title:</span> {row.title}
                      </div>
                    )}
                    {row.category && (
                      <div className="text-[11px] text-slate-300">
                        <span className="text-slate-400">Category:</span> {row.category}
                      </div>
                    )}
                    {row.keywords && row.keywords.length > 0 && (
                      <div className="text-[10px] text-cyan-200/90 line-clamp-2">
                        Tags ({row.keywords.length}): {row.keywords.join(", ")}
                      </div>
                    )}
                    {row.error && <div className="text-[11px] text-red-300">{row.error}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STAGE 3: Vector File Readiness & Re-Vectorize from Original + Groq Auto-Fix */}
          {liveStage === "inspect" && (
            <div className="space-y-2.5">
              <div className="text-[11px] text-cyan-200">
                Generated Files &amp; Marketplace Readiness (Delete old outputs &amp; re-vectorize from original if needed, or Auto-Fix issues with Groq)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
                {liveInspectRows.map((row) => (
                  <div
                    key={row.assetId}
                    className="rounded-xl border border-white/15 bg-black/40 p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/30 text-indigo-200 text-[10px] font-bold mr-1.5">
                          {row.formatExt}
                        </span>
                        <span className="font-semibold text-white truncate">{row.filename}</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          row.overallStatus === "pass"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : row.overallStatus === "warning"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-red-500/20 text-red-300"
                        }`}
                      >
                        {row.overallStatus.replace("_", " ")}
                      </span>
                    </div>
                    {row.findings.length > 0 && (
                      <div className="space-y-1 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-lg p-2">
                        {row.findings.slice(0, 3).map((f, idx) => (
                          <div key={idx}>
                            • <strong>{f.title}:</strong> {f.explanation}
                          </div>
                        ))}
                      </div>
                    )}
                    {row.fixNote && (
                      <div className="text-[11px] text-emerald-300">{row.fixNote}</div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void autoFixInspectRow(row.assetId)}
                        disabled={row.fixing || liveRunning}
                        className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-violet-500/25 border border-violet-400/50 text-violet-100 hover:bg-violet-500/40 disabled:opacity-50 cursor-pointer"
                      >
                        {row.fixing ? "Auto-Fixing…" : "Auto-Fix with Groq"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void reVectorizeSourceAndDeleteOld(row.sourceAssetId)}
                        disabled={liveRunning}
                        className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-amber-500/20 border border-amber-400/40 text-amber-200 hover:bg-amber-500/35 disabled:opacity-50 cursor-pointer"
                      >
                        Delete Old &amp; Re-Vectorize Original
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenInspector(row.assetId)}
                        className="px-2 py-1 rounded-lg text-[10px] bg-white/10 text-slate-200 hover:bg-white/20 cursor-pointer"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Working VectorCraft Action Recorder & Player Bar */}
      <div className="rounded-xl border border-violet-400/25 bg-[var(--sm-surface)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-violet-300">Action Tool:</span>
          <select
            aria-label="Saved VectorCraft action set"
            value={selectedSavedAction?.setId || ""}
            onChange={(e) => {
              const set = savedActionSets.find((item) => item.id === e.target.value);
              const name = set?.actions[0]?.name || "";
              void replaceEditorActionSet(set?.rawVcactions)
                .then(() => {
                  setSelectedSavedAction(set && name ? { setId: set.id, name } : null);
                  if (name) setActionNameInput(name);
                  setError(null);
                })
                .catch((err) => {
                  setError(err instanceof Error ? err.message : "Could not load the saved action set.");
                });
            }}
            disabled={
              !editorActionsReady ||
              savedActionsLoading ||
              actionBusy ||
              recordingAction ||
              savedActionSets.length === 0
            }
            className="max-w-44 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1 text-xs disabled:opacity-60"
          >
            {savedActionSets.length === 0 ? (
              <option value="">
                {savedActionsLoading ? "Loading saved actions…" : "No saved actions"}
              </option>
            ) : (
              savedActionSets.map((set) => (
                <option key={set.id} value={set.id}>
                  {set.name}
                </option>
              ))
            )}
          </select>
          <select
            aria-label="Saved VectorCraft action"
            value={selectedSavedAction?.name || ""}
            onChange={(e) => {
              const set = savedActionSets.find(
                (item) => item.id === selectedSavedAction?.setId
              );
              const action = set?.actions.find((item) => item.name === e.target.value);
              if (set && action) {
                setSelectedSavedAction({ setId: set.id, name: action.name });
                setActionNameInput(action.name);
              }
            }}
            disabled={!selectedSavedAction || savedActionsLoading || actionBusy || recordingAction}
            className="max-w-44 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1 text-xs disabled:opacity-60"
          >
            {(savedActionSets.find((set) => set.id === selectedSavedAction?.setId)?.actions || []).map(
              (action) => (
                <option key={action.name} value={action.name}>
                  {action.name}
                </option>
              )
            )}
          </select>
          <button
            type="button"
            onClick={() => void deleteSavedAction()}
            disabled={!selectedSavedAction || !editorActionsReady || actionBusy || recordingAction}
            aria-label="Delete saved VectorCraft action"
            title="Delete selected saved action"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-500/15 text-red-200 hover:bg-red-500/25 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void loadSavedActionSets()}
            disabled={savedActionsLoading}
            aria-label="Refresh saved VectorCraft actions"
            title="Refresh saved actions"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 text-slate-200 hover:bg-white/20 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${savedActionsLoading ? "animate-spin" : ""}`} />
          </button>
          <input
            type="text"
            value={actionNameInput}
            onChange={(e) => setActionNameInput(e.target.value)}
            placeholder="Action name"
            className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1 text-xs w-44"
          />
          {!recordingAction ? (
            <button
              type="button"
              onClick={() => void startRecordingAction()}
              disabled={!editorReady || !editorActionsReady || actionBusy}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/20 border border-red-400/40 text-red-200 hover:bg-red-500/30 disabled:opacity-50 cursor-pointer"
            >
              <CircleDot className="w-3.5 h-3.5" />
              Record Action
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void stopAndSaveAction()}
              disabled={!editorReady || actionBusy}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 animate-pulse cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              Stop &amp; Save Action
            </button>
          )}
          <button
            type="button"
            onClick={() => void playActionLive()}
            disabled={!editorReady || !editorActionsReady || actionBusy || recordingAction}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-50 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Play Action
          </button>
        </div>
        <span className="text-[11px] text-[var(--sm-muted)]">
          Default Canvas: A4 (4000 × 5350 px)
        </span>
      </div>

      {studioMode === "batch" && (
        <VectorCraftBatchPanel
          assets={assets}
          editorReady={editorReady}
          getApi={getApiCallback}
          onSavedAssets={() => onRefreshAssets?.()}
        />
      )}

      <div className="relative overflow-hidden rounded-2xl border border-violet-400/20 bg-[#262626] shadow-2xl shadow-black/30">
        {!editorReady && !editorFailed && (
          <div className="absolute inset-0 z-10 flex min-h-[420px] flex-col items-center justify-center gap-3 bg-[#262626] text-sm text-slate-200">
            <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
            <span>Loading original VectorCraft WebAssembly editor…</span>
            <span className="text-xs text-slate-400">The editor downloads its local WASM engine on first open.</span>
          </div>
        )}
        {editorFailed && !editorReady && (
          <div className="absolute inset-0 z-10 flex min-h-[420px] flex-col items-center justify-center gap-3 bg-[#262626] px-6 text-center text-sm text-slate-200">
            <p className="font-medium">VectorCraft did not finish loading.</p>
            <p className="max-w-xl text-xs leading-5 text-slate-400">
              Confirm that <code>npm run build:vectorcraft</code> completed and that this browser supports
              WebAssembly SIMD with WebGPU or WebGL2. Reload the page after resolving the build or browser error.
            </p>
            <button
              type="button"
              onClick={() => {
                setEditorFailed(false);
                setEditorReady(false);
                setEditorReloadKey((key) => key + 1);
              }}
              className="rounded-lg bg-violet-500 px-3 py-2 text-xs font-medium text-white hover:bg-violet-400"
            >
              Reload editor
            </button>
          </div>
        )}
        <iframe
          ref={frameRef}
          src={`/vectorcraft/index.html?reload=${editorReloadKey}`}
          title="Original VectorCraft vector editor"
          allow="fullscreen; clipboard-read; clipboard-write"
          referrerPolicy="same-origin"
          onLoad={() => {
            setEditorReady(false);
            setEditorFailed(false);
            setEditorActionsReady(false);
          }}
          className={`block w-full border-0 ${
            studioMode === "batch" ? "h-[360px]" : "h-[min(72vh,900px)] min-h-[520px]"
          }`}
        />
      </div>

      {studioMode === "single" && (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)]">
        <div className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Save edited artwork to StockMind</h2>
              <p className="mt-1 text-[11px] text-[var(--sm-muted)]">
                Creates a separate private asset revision. Original uploads are never overwritten.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void saveArtwork()}
              disabled={!editorReady || !selectedAsset || busy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-500 via-violet-500 to-cyan-500 px-3 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-950/30 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save artwork version
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
              Export format
              <select
                value={format}
                onChange={(event) => setFormat(event.currentTarget.value as ExportFormat)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
              >
                {SUPPORTED_EXPORTS.map((item) => (
                  <option key={item} value={item}>{item.toUpperCase()}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
              Artboard index (0-based)
              <input
                type="number"
                min="0"
                step="1"
                value={artboard}
                onChange={(event) => setArtboard(event.currentTarget.value)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
              />
            </label>
            {isRaster && (
              <>
                <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
                  Raster sizing
                  <select
                    value={sizingMode}
                    onChange={(event) =>
                      setSizingMode(event.currentTarget.value === "resolution" ? "resolution" : "dimensions")
                    }
                    className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
                  >
                    <option value="dimensions">Fit pixel bounds</option>
                    <option value="resolution">Set resolution</option>
                  </select>
                </label>
                {sizingMode === "dimensions" ? (
                  <>
                    <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
                      Maximum width (px)
                      <input
                        type="number"
                        min="1"
                        max="32768"
                        value={width}
                        onChange={(event) => setWidth(event.currentTarget.value)}
                        className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
                      />
                    </label>
                    <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
                      Maximum height (px)
                      <input
                        type="number"
                        min="1"
                        max="32768"
                        value={height}
                        onChange={(event) => setHeight(event.currentTarget.value)}
                        className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
                      />
                    </label>
                  </>
                ) : (
                  <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
                    Resolution (PPI)
                    <input
                      type="number"
                      min="1"
                      max="2400"
                      value={ppi}
                      onChange={(event) => setPpi(event.currentTarget.value)}
                      className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
                    />
                  </label>
                )}
                <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
                  Background
                  <select
                    value={background}
                    onChange={(event) => setBackground(event.currentTarget.value as typeof background)}
                    className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
                  >
                    <option value="transparent">Transparent</option>
                    <option value="white">White</option>
                    <option value="black">Black</option>
                  </select>
                </label>
              </>
            )}
            {supportsQuality && (
              <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
                Quality (0–100)
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={quality}
                  onChange={(event) => setQuality(event.currentTarget.value)}
                  className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-2 text-xs text-[var(--sm-text)]"
                />
              </label>
            )}
          </div>
          <p className="mt-3 text-[10px] leading-4 text-[var(--sm-muted)]">
            SVG, PDF, EPS, PNG, JPEG and WebP are native VectorCraft export formats and are validated again
            on the server. Raster pixel bounds preserve the selected artboard's proportions; resolution mode
            sets PPI instead. Background and quality apply only where supported.
          </p>
          {savedAssetId && (
            <button
              type="button"
              onClick={() => onOpenInspector(savedAssetId)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-400/10"
            >
              Open saved version in AI Inspector & Technical Validation
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4">
          <h2 className="text-sm font-semibold">StockMind handoff</h2>
          <p className="mt-1 text-[11px] leading-5 text-[var(--sm-muted)]">
            Saved artwork is a separate Asset Library record linked to its source. Continue with the existing
            AI Inspector, technical checks, Metadata Studio, Marketplace Readiness, Duplicate Radar and Export Center.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => selectedAsset && onOpenInspector(selectedAsset.id)}
              disabled={!selectedAsset}
              className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-3 py-2 text-xs hover:border-[var(--sm-cyan)] disabled:opacity-50"
            >
              Open selected asset inspector
            </button>
            <button
              type="button"
              onClick={onBackToLibrary}
              className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-3 py-2 text-xs hover:border-[var(--sm-cyan)]"
            >
              Browse Asset Library
            </button>
          </div>
        </div>
      </div>
      )}
    </section>
  );
}
