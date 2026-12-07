"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FolderUp,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import type { AssetRecord } from "@/lib/types";
import type { RasterBackground, RasterSizingMode } from "@/lib/vectorcraft-export";
import {
  isRasterFormat,
  parseVcActionsText,
  RASTER_FORMATS,
  validateArtboardConfig,
  VECTOR_FORMATS,
  VECTORCRAFT_LIMITS,
  type ArtboardUnit,
  type BatchExportFormat,
  type BatchWorkflowKind,
  type PlacementMode,
} from "@/lib/vectorcraft-batch";
import {
  extractVcActionsFromEditor,
  runVectorCraftDocumentPipeline,
  type VectorCraftEditorApi,
} from "@/lib/vectorcraft-runner";

export type { VectorCraftEditorApi };

interface SavedActionSet {
  id: string;
  name: string;
  source: string;
  actions: Array<{ name: string; stepCount: number }>;
  rawVcactions: string;
  updatedAt: string;
}

interface BatchOutputFile {
  filename: string;
  format: BatchExportFormat;
  bytes: Uint8Array;
  savedToStockMind: boolean;
  savedAssetId?: string;
}

interface BatchQueueItem {
  queueId: string;
  sourceType: "library" | "local";
  sourceAssetId?: string;
  filename: string;
  sizeBytes: number;
  localFile?: File;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  stage: string;
  error?: string;
  outputs: BatchOutputFile[];
}

const ARTBOARD_PRESETS: Array<{ label: string; width: number; height: number; unit: ArtboardUnit }> = [
  { label: "A4 (4000 × 5350 px)", width: 4000, height: 5350, unit: "Pixels" },
  { label: "1080 × 1080 px (Square)", width: 1080, height: 1080, unit: "Pixels" },
  { label: "2000 × 2000 px (Stock Hi-Res)", width: 2000, height: 2000, unit: "Pixels" },
  { label: "4000 × 3000 px (4:3 Stock)", width: 4000, height: 3000, unit: "Pixels" },
  { label: "A4 Print (210 × 297 mm)", width: 210, height: 297, unit: "Millimeters" },
  { label: "12 × 8 in (Print)", width: 12, height: 8, unit: "Inches" },
];

const DEFAULT_TRACE_PRESETS = [
  "Default",
  "High Fidelity Photo",
  "Low Fidelity Photo",
  "3 Colors",
  "6 Colors",
  "16 Colors",
  "Shades of Gray",
  "Black and White Logo",
  "Sketched Art",
  "Silhouettes",
  "Line Art",
  "Technical Drawing",
];

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VectorCraftBatchPanel({
  assets,
  editorReady,
  getApi,
  onSavedAssets,
}: {
  assets: AssetRecord[];
  editorReady: boolean;
  getApi: () => VectorCraftEditorApi | null;
  onSavedAssets: () => void;
}) {
  // 1. Artboard setup (Default A4 4000 x 5350 px)
  const [artboardWidth, setArtboardWidth] = useState("4000");
  const [artboardHeight, setArtboardHeight] = useState("5350");
  const [artboardUnit, setArtboardUnit] = useState<ArtboardUnit>("Pixels");
  const [placementMode, setPlacementMode] = useState<PlacementMode>("fit");

  // 2. Action / workflow setup
  const [workflowKind, setWorkflowKind] = useState<BatchWorkflowKind>("image_trace_expand");
  const [tracePresets, setTracePresets] = useState<string[]>(DEFAULT_TRACE_PRESETS);
  const [selectedTracePreset, setSelectedTracePreset] = useState("6 Colors");
  const [actionSets, setActionSets] = useState<SavedActionSet[]>([]);
  const [selectedActionSetId, setSelectedActionSetId] = useState("");
  const [selectedActionName, setSelectedActionName] = useState("");
  const [syncingActions, setSyncingActions] = useState(false);
  const vcActionsInputRef = useRef<HTMLInputElement>(null);

  // 3. Batch source items
  const [selectedLibraryIds, setSelectedLibraryIds] = useState<Set<string>>(new Set());
  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const localFilesInputRef = useRef<HTMLInputElement>(null);

  // 4. Multi-format export (Default .eps + .jpg + .svg with exact base filename)
  const [selectedFormats, setSelectedFormats] = useState<Set<BatchExportFormat>>(
    new Set(["eps", "jpg", "svg"])
  );
  const [preserveBaseName, setPreserveBaseName] = useState(true);
  const [rasterSizingMode, setRasterSizingMode] = useState<RasterSizingMode>("dimensions");
  const [rasterWidth, setRasterWidth] = useState("4000");
  const [rasterHeight, setRasterHeight] = useState("5350");
  const [rasterPpi, setRasterPpi] = useState("300");
  const [rasterQuality, setRasterQuality] = useState("90");
  const [rasterBg, setRasterBg] = useState<RasterBackground>("transparent");

  // 5. Execution controls
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [banner, setBanner] = useState<{ type: "info" | "error"; text: string } | null>(null);

  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  pausedRef.current = paused;

  const loadSavedActionSets = useCallback(async () => {
    try {
      const res = await fetch("/api/vectorcraft/actions", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { actionSets?: SavedActionSet[] };
      const sets = data.actionSets || [];
      setActionSets(sets);
      if (sets.length > 0 && !selectedActionSetId) {
        setSelectedActionSetId(sets[0].id);
        setSelectedActionName(sets[0].actions[0]?.name || "");
      }
    } catch {
      // Ignore transient load errors
    }
  }, [selectedActionSetId]);

  useEffect(() => {
    void loadSavedActionSets();
  }, [loadSavedActionSets]);

  // Load live Image Trace presets when VectorCraft editor is ready
  useEffect(() => {
    if (!editorReady) return;
    const api = getApi();
    if (!api) return;
    api
      .execute("imageTrace.presets")
      .then((res) => {
        const obj = res as { presets?: Array<{ name?: string }> } | null;
        const names = (obj?.presets || [])
          .map((p) => p.name)
          .filter((n): n is string => typeof n === "string" && n.length > 0);
        if (names.length > 0) setTracePresets(names);
      })
      .catch(() => {
        // Keep built-in preset list
      });
  }, [editorReady, getApi]);

  const activeActionSet = useMemo(
    () => actionSets.find((s) => s.id === selectedActionSetId) || null,
    [actionSets, selectedActionSetId]
  );

  // Sync saved actions directly from VectorCraft Actions panel via ui.actionSet.save
  async function syncActionsFromEditor() {
    const api = getApi();
    if (!api) {
      setBanner({ type: "error", text: "VectorCraft editor is not ready yet." });
      return;
    }
    setSyncingActions(true);
    setBanner(null);
    try {
      const extracted = await extractVcActionsFromEditor(api);
      if (!extracted) {
        setBanner({
          type: "info",
          text: "VectorCraft did not expose a .vcactions file in its virtual FS. Export your action set from VectorCraft's Actions panel and click 'Import .vcactions'.",
        });
        return;
      }

      const parsed = parseVcActionsText(
        extracted.rawText,
        extracted.filename.replace(/\.vcactions$/i, "")
      );

      const res = await fetch("/api/vectorcraft/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawVcactions: extracted.rawText,
          setName: parsed.setName,
          source: "editor_sync",
        }),
      });
      const saved = (await res.json()) as { actionSet?: SavedActionSet; error?: string };
      if (!res.ok || !saved.actionSet) {
        throw new Error(saved.error || "Could not save synced action set.");
      }

      await loadSavedActionSets();
      setSelectedActionSetId(saved.actionSet.id);
      setSelectedActionName(saved.actionSet.actions[0]?.name || "");
      setWorkflowKind("saved_action");
      setBanner({
        type: "info",
        text: `Synced action set "${saved.actionSet.name}" (${saved.actionSet.actions.length} action(s)) from VectorCraft.`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Could not sync actions from VectorCraft.",
      });
    } finally {
      setSyncingActions(false);
    }
  }

  async function importVcActionsFile(file?: File) {
    if (!file) return;
    setBanner(null);
    try {
      if (file.size > VECTORCRAFT_LIMITS.maxActionFileBytes) {
        throw new Error("Action file exceeds VectorCraft's 8 MiB limit.");
      }
      const rawText = await file.text();
      const parsed = parseVcActionsText(rawText, file.name.replace(/\.vcactions$/i, ""));
      const res = await fetch("/api/vectorcraft/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawVcactions: rawText,
          setName: parsed.setName,
          source: "uploaded_vcactions",
        }),
      });
      const data = (await res.json()) as { actionSet?: SavedActionSet; error?: string };
      if (!res.ok || !data.actionSet) {
        throw new Error(data.error || "Failed to import .vcactions file.");
      }
      await loadSavedActionSets();
      setSelectedActionSetId(data.actionSet.id);
      setSelectedActionName(data.actionSet.actions[0]?.name || "");
      setWorkflowKind("saved_action");
      setBanner({
        type: "info",
        text: `Imported "${data.actionSet.name}" with ${data.actionSet.actions.length} saved action(s).`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to import .vcactions file.",
      });
    } finally {
      if (vcActionsInputRef.current) vcActionsInputRef.current.value = "";
    }
  }

  function addSelectedLibraryAssetsToQueue() {
    const chosen = assets.filter((a) => selectedLibraryIds.has(a.id));
    if (chosen.length === 0) return;
    setQueue((prev) => {
      const existingIds = new Set(prev.map((q) => q.sourceAssetId).filter(Boolean));
      const additions: BatchQueueItem[] = chosen
        .filter((a) => !existingIds.has(a.id))
        .map((a) => ({
          queueId: crypto.randomUUID(),
          sourceType: "library",
          sourceAssetId: a.id,
          filename: a.originalFilename,
          sizeBytes: a.fileSizeBytes,
          status: a.fileSizeBytes > VECTORCRAFT_LIMITS.maxFileBytes ? "failed" : "queued",
          stage:
            a.fileSizeBytes > VECTORCRAFT_LIMITS.maxFileBytes
              ? "Exceeds 50 MB limit"
              : "Ready",
          error:
            a.fileSizeBytes > VECTORCRAFT_LIMITS.maxFileBytes
              ? "File exceeds VectorCraft's 50 MB single-file transfer limit."
              : undefined,
          outputs: [],
        }));
      return [...prev, ...additions];
    });
    setSelectedLibraryIds(new Set());
  }

  function addLocalFilesToQueue(files: FileList | null) {
    if (!files || files.length === 0) return;
    const additions: BatchQueueItem[] = Array.from(files).map((f) => ({
      queueId: crypto.randomUUID(),
      sourceType: "local",
      filename: f.name,
      sizeBytes: f.size,
      localFile: f,
      status:
        f.size === 0 || f.size > VECTORCRAFT_LIMITS.maxFileBytes ? "failed" : "queued",
      stage:
        f.size === 0
          ? "Empty file"
          : f.size > VECTORCRAFT_LIMITS.maxFileBytes
          ? "Exceeds 50 MB limit"
          : "Ready",
      error:
        f.size === 0
          ? "File is empty."
          : f.size > VECTORCRAFT_LIMITS.maxFileBytes
          ? "File exceeds VectorCraft's 50 MB single-file transfer limit."
          : undefined,
      outputs: [],
    }));
    setQueue((prev) => [...prev, ...additions]);
    if (localFilesInputRef.current) localFilesInputRef.current.value = "";
  }

  function toggleFormat(fmt: BatchExportFormat) {
    setSelectedFormats((prev) => {
      const next = new Set(prev);
      if (next.has(fmt)) {
        if (next.size > 1) next.delete(fmt);
      } else {
        next.add(fmt);
      }
      return next;
    });
  }

  function updateQueueItem(queueId: string, patch: Partial<BatchQueueItem>) {
    setQueue((prev) => prev.map((item) => (item.queueId === queueId ? { ...item, ...patch } : item)));
  }

  async function processSingleQueueItem(
    item: BatchQueueItem,
    api: VectorCraftEditorApi,
    skipActionSetLoad = false
  ) {
    if (item.sizeBytes > VECTORCRAFT_LIMITS.maxFileBytes) {
      throw new Error("File exceeds VectorCraft's 50 MB transfer limit.");
    }

    updateQueueItem(item.queueId, { status: "running", stage: "Reading source file…", error: undefined });
    let bytes: Uint8Array;
    if (item.sourceType === "library" && item.sourceAssetId) {
      const res = await fetch(`/api/assets/${item.sourceAssetId}/file?variant=original`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to read asset from private StockMind storage.");
      bytes = new Uint8Array(await res.arrayBuffer());
    } else if (item.localFile) {
      bytes = new Uint8Array(await item.localFile.arrayBuffer());
    } else {
      throw new Error("Source bytes unavailable.");
    }

    const results = await runVectorCraftDocumentPipeline({
      api,
      filename: item.filename,
      sourceBytes: bytes,
      artboardWidth: Number(artboardWidth),
      artboardHeight: Number(artboardHeight),
      artboardUnit,
      placementMode,
      workflowKind,
      tracePreset: selectedTracePreset,
      savedActionSet: activeActionSet
        ? { name: activeActionSet.name, rawVcactions: activeActionSet.rawVcactions }
        : null,
      savedActionName: selectedActionName,
      skipActionSetLoad,
      preserveBaseName,
      formats: Array.from(selectedFormats),
      rasterOptions: {
        sizingMode: rasterSizingMode,
        width: Number(rasterWidth),
        height: Number(rasterHeight),
        ppi: Number(rasterPpi),
        quality: Number(rasterQuality),
        background: rasterBg,
      },
      onStage: (stage) => updateQueueItem(item.queueId, { stage }),
    });

    const outputs: BatchOutputFile[] = results.map((r) => ({
      ...r,
      savedToStockMind: false,
    }));

    updateQueueItem(item.queueId, {
      status: "completed",
      stage: `Done (${outputs.length} file${outputs.length === 1 ? "" : "s"})`,
      outputs,
    });
  }

  async function runBatch(onlyFailed = false) {
    const api = getApi();
    if (!api) {
      setBanner({ type: "error", text: "VectorCraft editor is still loading." });
      return;
    }
    try {
      validateArtboardConfig({
        width: Number(artboardWidth),
        height: Number(artboardHeight),
        unit: artboardUnit,
        placement: placementMode,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Invalid artboard dimensions.",
      });
      return;
    }

    const targets = queue.filter((q) =>
      onlyFailed ? q.status === "failed" || q.status === "cancelled" : q.status === "queued"
    );
    if (targets.length === 0) {
      setBanner({ type: "info", text: "No matching items in the batch queue." });
      return;
    }

    cancelledRef.current = false;
    setPaused(false);
    setRunning(true);
    setBanner(null);

    for (let idx = 0; idx < targets.length; idx++) {
      const item = targets[idx];
      while (pausedRef.current && !cancelledRef.current) {
        await new Promise((r) => setTimeout(r, 250));
      }
      if (cancelledRef.current) {
        updateQueueItem(item.queueId, { status: "cancelled", stage: "Cancelled by user" });
        continue;
      }
      try {
        await processSingleQueueItem(item, api, idx > 0);
      } catch (err) {
        updateQueueItem(item.queueId, {
          status: "failed",
          stage: "Failed",
          error: err instanceof Error ? err.message : "Batch item failed.",
        });
      }
    }

    setRunning(false);
  }

  async function saveAllCompletedToStockMind() {
    const completed = queue.filter(
      (q) => q.status === "completed" && q.outputs.some((o) => !o.savedToStockMind)
    );
    if (completed.length === 0) return;

    setSavingAll(true);
    setBanner(null);
    let savedCount = 0;
    let failCount = 0;

    for (const item of completed) {
      const updatedOutputs: BatchOutputFile[] = [];
      for (const out of item.outputs) {
        if (out.savedToStockMind) {
          updatedOutputs.push(out);
          continue;
        }
        try {
          const formData = new FormData();
          const fileObj = new File([toArrayBuffer(out.bytes)], out.filename);
          if (item.sourceType === "library" && item.sourceAssetId) {
            formData.set("file", fileObj);
            const res = await fetch(`/api/assets/${item.sourceAssetId}/vectorcraft/versions`, {
              method: "POST",
              body: formData,
            });
            const data = (await res.json()) as { asset?: { id: string } };
            if (!res.ok) throw new Error("Version save failed");
            updatedOutputs.push({ ...out, savedToStockMind: true, savedAssetId: data.asset?.id });
          } else {
            formData.append("files", fileObj);
            const res = await fetch("/api/assets", { method: "POST", body: formData });
            const data = (await res.json()) as {
              results?: Array<{ ok: boolean; assetId?: string }>;
            };
            if (!res.ok || !data.results?.[0]?.ok) throw new Error("Asset upload failed");
            updatedOutputs.push({
              ...out,
              savedToStockMind: true,
              savedAssetId: data.results[0].assetId,
            });
          }
          savedCount += 1;
        } catch {
          failCount += 1;
          updatedOutputs.push(out);
        }
      }
      updateQueueItem(item.queueId, { outputs: updatedOutputs });
    }

    setSavingAll(false);
    onSavedAssets();
    setBanner({
      type: failCount > 0 ? "error" : "info",
      text: `Saved ${savedCount} batch output file(s) to StockMind (${failCount} failed). Originals were not overwritten.`,
    });
  }

  async function downloadBatchZip() {
    const completedItems = queue.filter((q) => q.outputs.length > 0);
    if (completedItems.length === 0) return;
    setZipping(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const usedNames = new Set<string>();
      const exportedRows: Array<{ exportFilename: string; lookupAssetId?: string }> = [];

      for (const item of completedItems) {
        for (const out of item.outputs) {
          let name = out.filename;
          let n = 2;
          while (usedNames.has(name)) {
            name = out.filename.replace(/(\.[^.]+)$/, `_${n}$1`);
            n += 1;
          }
          usedNames.add(name);
          zip.file(name, out.bytes);
          exportedRows.push({
            exportFilename: name,
            lookupAssetId: out.savedAssetId || item.sourceAssetId,
          });
        }
      }

      // Fetch saved metadata for linked/saved assets and bundle per-marketplace CSVs in the same ZIP folder
      const metaByAsset = new Map<
        string,
        Array<{
          marketplace: string;
          title: string;
          description: string;
          keywords: string[];
          category: string | null;
          isAiGeneratedDisclosed: boolean;
        }>
      >();
      const uniqueIds = Array.from(
        new Set(exportedRows.map((r) => r.lookupAssetId).filter((id): id is string => Boolean(id)))
      );
      await Promise.all(
        uniqueIds.map(async (id) => {
          try {
            const res = await fetch(`/api/assets/${id}/metadata`, { cache: "no-store" });
            if (!res.ok) return;
            const data = (await res.json()) as {
              metadataSets?: Array<{
                marketplace: string;
                title: string;
                description: string;
                keywords: string[];
                category: string | null;
                isAiGeneratedDisclosed: boolean;
              }>;
            };
            if (data.metadataSets) metaByAsset.set(id, data.metadataSets);
          } catch {
            // Skip unreachable metadata
          }
        })
      );

      const allMarketplaces = Array.from(
        new Set(
          Array.from(metaByAsset.values())
            .flat()
            .map((m) => m.marketplace)
        )
      );
      const escapeCsv = (val: string) =>
        /[",\n\r]/.test(val) ? `"${val.replace(/"/g, '""')}"` : val;

      for (const mp of allMarketplaces) {
        const lines = ["Filename,Title,Description,Keywords,Category,AI_Generated"];
        for (const row of exportedRows) {
          const sets = row.lookupAssetId ? metaByAsset.get(row.lookupAssetId) || [] : [];
          const m = sets.find((s) => s.marketplace === mp);
          lines.push(
            [
              escapeCsv(row.exportFilename),
              escapeCsv(m?.title || ""),
              escapeCsv(m?.description || ""),
              escapeCsv((m?.keywords || []).join("; ")),
              escapeCsv(m?.category || ""),
              m?.isAiGeneratedDisclosed ? "yes" : "no",
            ].join(",")
          );
        }
        zip.file(`${mp}.csv`, lines.join("\n"));
      }

      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `vectorcraft_submission_bundle_${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setZipping(false);
    }
  }

  const completedCount = queue.filter((q) => q.status === "completed").length;
  const failedCount = queue.filter((q) => q.status === "failed").length;
  const totalOutputs = queue.reduce((acc, q) => acc + q.outputs.length, 0);
  const totalOutputBytes = queue.reduce(
    (acc, q) => acc + q.outputs.reduce((s, o) => s + o.bytes.byteLength, 0),
    0
  );
  const progressPct = queue.length > 0 ? Math.round(((completedCount + failedCount) / queue.length) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Honest limits & API capability notice */}
      <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-100 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div>
            <strong>Verified Limits:</strong> Single-file transfer &amp; StockMind storage cap is{" "}
            <strong>50 MB</strong> (configured via <code>STOCKMIND_MAX_UPLOAD_MB</code>), raster export max{" "}
            <strong>32,768 px / 25 MP</strong>, and saved <code>.vcactions</code> max <strong>8 MiB</strong>.
            Batch runs sequentially in browser WASM (1 document open at a time) so large multi-hundred-file batches stay bounded by browser tab RAM.
          </div>
          <div className="text-amber-200/80">
            VectorCraft WASM does not expose a direct action-list query API; sync your recorded actions via{" "}
            <strong>Sync from Editor</strong> (<code>ui.actionSet.save</code>) or import a{" "}
            <code>.vcactions</code> file, or use verified built-in <code>Image Trace</code> / <code>Expand</code> commands.
          </div>
        </div>
      </div>

      {banner && (
        <div
          role={banner.type === "error" ? "alert" : "status"}
          className={`rounded-xl border px-3 py-2.5 text-xs ${
            banner.type === "error"
              ? "border-red-400/30 bg-red-500/10 text-red-200"
              : "border-cyan-400/30 bg-cyan-500/10 text-cyan-100"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* 1. Artboard Setup Before Import */}
        <div className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400" />
              1. Artboard Setup (Pre-Import)
            </h3>
          </div>
          <select
            aria-label="Artboard preset"
            onChange={(e) => {
              const p = ARTBOARD_PRESETS[Number(e.target.value)];
              if (!p) return;
              setArtboardWidth(String(p.width));
              setArtboardHeight(String(p.height));
              setArtboardUnit(p.unit);
            }}
            defaultValue=""
            className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs"
          >
            <option value="">Choose artboard preset…</option>
            {ARTBOARD_PRESETS.map((p, idx) => (
              <option key={p.label} value={idx}>
                {p.label}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
              Width
              <input
                type="number"
                min="1"
                step="any"
                value={artboardWidth}
                onChange={(e) => setArtboardWidth(e.target.value)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1.5 text-xs text-[var(--sm-text)]"
              />
            </label>
            <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
              Height
              <input
                type="number"
                min="1"
                step="any"
                value={artboardHeight}
                onChange={(e) => setArtboardHeight(e.target.value)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1.5 text-xs text-[var(--sm-text)]"
              />
            </label>
            <label className="space-y-1 text-[10px] text-[var(--sm-muted)]">
              Unit
              <select
                value={artboardUnit}
                onChange={(e) => setArtboardUnit(e.target.value as ArtboardUnit)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2 py-1.5 text-xs text-[var(--sm-text)]"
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
          </div>

          <div className="space-y-1">
            <span className="text-[10px] text-[var(--sm-muted)]">Image Placement Mode</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(["center", "fit", "fill"] as PlacementMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPlacementMode(mode)}
                  className={`py-1.5 rounded-lg text-xs font-medium border capitalize transition cursor-pointer ${
                    placementMode === mode
                      ? "bg-cyan-500/20 border-cyan-400/60 text-cyan-200"
                      : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)]"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 2. Action Selection / Saved VectorCraft Actions */}
        <div className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-violet-400" />
              2. Action / Macro Step
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void syncActionsFromEditor()}
                disabled={!editorReady || syncingActions || running}
                className="px-2 py-1 rounded-lg text-[10px] font-medium bg-violet-500/20 border border-violet-400/40 text-violet-200 hover:bg-violet-500/30 disabled:opacity-50 cursor-pointer"
              >
                {syncingActions ? "Syncing…" : "Sync from Editor"}
              </button>
              <button
                type="button"
                onClick={() => vcActionsInputRef.current?.click()}
                disabled={running}
                className="px-2 py-1 rounded-lg text-[10px] font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-cyan-400/50 cursor-pointer"
              >
                Import .vcactions
              </button>
              <input
                ref={vcActionsInputRef}
                type="file"
                accept=".vcactions,.aia,.json"
                onChange={(e) => void importVcActionsFile(e.currentTarget.files?.[0])}
                className="hidden"
              />
            </div>
          </div>

          <label className="space-y-1 text-[10px] text-[var(--sm-muted)] block">
            Action Mode
            <select
              value={workflowKind}
              onChange={(e) => setWorkflowKind(e.target.value as BatchWorkflowKind)}
              className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs text-[var(--sm-text)]"
            >
              <option value="image_trace_expand">VectorCraft: Image Trace &amp; Expand</option>
              <option value="image_trace">VectorCraft: Image Trace (Live)</option>
              <option value="expand_artwork">VectorCraft: Expand Artwork</option>
              <option value="saved_action">Saved VectorCraft Action (.vcactions)</option>
              <option value="none">None (Place on Artboard &amp; Export Only)</option>
            </select>
          </label>

          {/* Always-visible Saved VectorCraft Actions Quick Picker */}
          {actionSets.length > 0 && (
            <div className="rounded-lg border border-violet-400/25 bg-violet-500/5 p-2 space-y-1.5">
              <div className="text-[10px] font-semibold text-violet-200">
                Saved VectorCraft Actions ({actionSets.reduce((n, s) => n + s.actions.length, 0)})
              </div>
              <div className="flex flex-wrap gap-1">
                {actionSets.flatMap((set) =>
                  set.actions.map((act) => {
                    const active =
                      workflowKind === "saved_action" &&
                      selectedActionSetId === set.id &&
                      selectedActionName === act.name;
                    return (
                      <button
                        key={`${set.id}:${act.name}`}
                        type="button"
                        onClick={() => {
                          setWorkflowKind("saved_action");
                          setSelectedActionSetId(set.id);
                          setSelectedActionName(act.name);
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] border transition cursor-pointer ${
                          active
                            ? "bg-violet-500 text-white border-violet-300"
                            : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)] hover:text-white"
                        }`}
                        title={`Set: ${set.name}`}
                      >
                        {act.name}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {(workflowKind === "image_trace_expand" || workflowKind === "image_trace") && (
            <label className="space-y-1 text-[10px] text-[var(--sm-muted)] block">
              Image Trace Preset
              <select
                value={selectedTracePreset}
                onChange={(e) => setSelectedTracePreset(e.target.value)}
                className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs text-[var(--sm-text)]"
              >
                {tracePresets.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          )}

          {workflowKind === "saved_action" && (
            <div className="space-y-2">
              {actionSets.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--sm-border)] p-2.5 text-[11px] text-[var(--sm-muted)]">
                  No saved action sets in StockMind yet. Record an action in VectorCraft&apos;s Actions panel, then click <strong>Sync from Editor</strong> or <strong>Import .vcactions</strong>.
                </div>
              ) : (
                <>
                  <select
                    value={selectedActionSetId}
                    onChange={(e) => {
                      const next = actionSets.find((s) => s.id === e.target.value);
                      setSelectedActionSetId(e.target.value);
                      setSelectedActionName(next?.actions[0]?.name || "");
                    }}
                    className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1.5 text-xs"
                  >
                    {actionSets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.actions.length} actions)
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedActionName}
                    onChange={(e) => setSelectedActionName(e.target.value)}
                    className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-1.5 text-xs"
                  >
                    {(activeActionSet?.actions || []).map((a) => (
                      <option key={a.name} value={a.name}>
                        {a.name} {a.stepCount > 0 ? `(${a.stepCount} steps)` : ""}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          )}
        </div>

        {/* 3. Multi-Format Export (Vector vs Raster) */}
        <div className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4 space-y-3">
          <h3 className="text-sm font-semibold">3. Export Formats</h3>
          <div className="space-y-2 text-[11px]">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">
                Vector Exports
              </span>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {VECTOR_FORMATS.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => toggleFormat(fmt)}
                    className={`px-2.5 py-1 rounded-lg border font-medium uppercase transition cursor-pointer ${
                      selectedFormats.has(fmt)
                        ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-200"
                        : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)]"
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">
                Raster Exports
              </span>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {RASTER_FORMATS.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => toggleFormat(fmt)}
                    className={`px-2.5 py-1 rounded-lg border font-medium uppercase transition cursor-pointer ${
                      selectedFormats.has(fmt)
                        ? "bg-cyan-500/20 border-cyan-400/60 text-cyan-200"
                        : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)]"
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-[var(--sm-muted)] pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={preserveBaseName}
              onChange={(e) => setPreserveBaseName(e.target.checked)}
            />
            Preserve exact base filename (e.g. name.eps, name.jpg, name.svg)
          </label>

          {Array.from(selectedFormats).some(isRasterFormat) && (
            <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[var(--sm-border)]">
              <label className="text-[10px] text-[var(--sm-muted)]">
                Sizing
                <select
                  value={rasterSizingMode}
                  onChange={(e) =>
                    setRasterSizingMode(e.target.value === "resolution" ? "resolution" : "dimensions")
                  }
                  className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-1.5 py-1 text-xs mt-0.5"
                >
                  <option value="dimensions">Pixels</option>
                  <option value="resolution">PPI</option>
                </select>
              </label>
              {rasterSizingMode === "dimensions" ? (
                <>
                  <label className="text-[10px] text-[var(--sm-muted)]">
                    Max W
                    <input
                      type="number"
                      value={rasterWidth}
                      onChange={(e) => setRasterWidth(e.target.value)}
                      className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-1.5 py-1 text-xs mt-0.5"
                    />
                  </label>
                  <label className="text-[10px] text-[var(--sm-muted)]">
                    Max H
                    <input
                      type="number"
                      value={rasterHeight}
                      onChange={(e) => setRasterHeight(e.target.value)}
                      className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-1.5 py-1 text-xs mt-0.5"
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
                    className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-1.5 py-1 text-xs mt-0.5"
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
                  className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-1.5 py-1 text-xs mt-0.5"
                />
              </label>
              <label className="text-[10px] text-[var(--sm-muted)] col-span-2">
                Background
                <select
                  value={rasterBg}
                  onChange={(e) => setRasterBg(e.target.value as RasterBackground)}
                  className="w-full rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-1.5 py-1 text-xs mt-0.5"
                >
                  <option value="transparent">Transparent</option>
                  <option value="white">White</option>
                  <option value="black">Black</option>
                </select>
              </label>
            </div>
          )}
        </div>
      </div>

      {/* 4. Multi-Image Source Picker + Queue & Execution */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Source Picker */}
        <div className="xl:col-span-5 rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">4. Add Images to Batch</h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => localFilesInputRef.current?.click()}
                disabled={running}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-cyan-400/50 cursor-pointer"
              >
                <FolderUp className="w-3.5 h-3.5 text-cyan-400" />
                Local Files
              </button>
              <input
                ref={localFilesInputRef}
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp,.svg,.pdf,.eps,.ai"
                onChange={(e) => addLocalFilesToQueue(e.currentTarget.files)}
                className="hidden"
              />
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
            {assets.length === 0 ? (
              <div className="text-xs text-[var(--sm-muted)] py-4 text-center">
                No Asset Library items yet. Upload local files or add assets in Upload Studio.
              </div>
            ) : (
              assets.map((a) => {
                const checked = selectedLibraryIds.has(a.id);
                return (
                  <label
                    key={a.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                      checked
                        ? "bg-indigo-500/15 border-indigo-400/50"
                        : "bg-[var(--sm-elevated)]/60 border-[var(--sm-border)]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedLibraryIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(a.id)) next.delete(a.id);
                            else next.add(a.id);
                            return next;
                          })
                        }
                      />
                      <span className="truncate">{a.originalFilename}</span>
                    </span>
                    <span className="text-[10px] text-[var(--sm-muted)] shrink-0">
                      {formatBytes(a.fileSizeBytes)}
                    </span>
                  </label>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedLibraryIds(new Set(assets.map((a) => a.id)))}
              className="text-[11px] text-cyan-300 hover:underline cursor-pointer"
            >
              Select all ({assets.length})
            </button>
            <button
              type="button"
              onClick={addSelectedLibraryAssetsToQueue}
              disabled={selectedLibraryIds.size === 0 || running}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500 hover:bg-indigo-400 text-white disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Queue Selected ({selectedLibraryIds.size})
            </button>
          </div>
        </div>

        {/* Batch Queue & Controls */}
        <div className="xl:col-span-7 rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                5. Batch Queue ({completedCount}/{queue.length} completed)
              </h3>
              <p className="text-[11px] text-[var(--sm-muted)]">
                {totalOutputs} exported file(s) · {formatBytes(totalOutputBytes)} total
                {totalOutputBytes > VECTORCRAFT_LIMITS.recommendedBatchTotalWarningBytes &&
                  " · High memory usage — save or download ZIP soon"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!running ? (
                <button
                  type="button"
                  onClick={() => void runBatch(false)}
                  disabled={!editorReady || queue.every((q) => q.status !== "queued")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gradient-to-r from-indigo-500 to-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start Batch
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setPaused((p) => !p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                  >
                    {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    {paused ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cancelledRef.current = true;
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-red-500/20 border border-red-400/40 text-red-200 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </>
              )}
              {failedCount > 0 && !running && (
                <button
                  type="button"
                  onClick={() => void runBatch(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry Failed ({failedCount})
                </button>
              )}
              {totalOutputs > 0 && !running && (
                <>
                  <button
                    type="button"
                    onClick={() => void saveAllCompletedToStockMind()}
                    disabled={savingAll}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 cursor-pointer"
                  >
                    {savingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    Save to StockMind
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadBatchZip()}
                    disabled={zipping}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-violet-500/20 border border-violet-400/40 text-violet-200 cursor-pointer"
                  >
                    {zipping ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                    Download ZIP
                  </button>
                </>
              )}
              {queue.length > 0 && !running && (
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="p-1.5 rounded-lg text-[var(--sm-muted)] hover:text-red-300 cursor-pointer"
                  title="Clear queue"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {queue.length > 0 && (
            <div className="h-1.5 rounded-full bg-[var(--sm-elevated)] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}

          <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
            {queue.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--sm-border)] p-6 text-center text-xs text-[var(--sm-muted)]">
                Queue is empty. Select Asset Library items or local files to start batch processing.
              </div>
            ) : (
              queue.map((item) => (
                <div
                  key={item.queueId}
                  className="rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)]/70 px-3 py-2 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{item.filename}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          item.status === "completed"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : item.status === "failed"
                            ? "bg-red-500/20 text-red-300"
                            : item.status === "running"
                            ? "bg-cyan-500/20 text-cyan-300"
                            : "bg-slate-700/60 text-slate-300"
                        }`}
                      >
                        {item.status === "completed" && <CheckCircle2 className="w-3 h-3 inline mr-1" />}
                        {item.stage}
                      </span>
                      {item.status === "failed" && !running && (
                        <button
                          type="button"
                          onClick={() => updateQueueItem(item.queueId, { status: "queued", stage: "Ready", error: undefined })}
                          className="text-[10px] text-cyan-300 hover:underline cursor-pointer"
                          title="Re-queue this item"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  {item.error && <div className="text-[11px] text-red-300">{item.error}</div>}
                  {item.outputs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {item.outputs.map((out) => (
                        <span
                          key={out.filename}
                          className="px-1.5 py-0.5 rounded bg-slate-900/70 border border-white/10 text-[10px] text-slate-300"
                        >
                          {out.filename} ({formatBytes(out.bytes.byteLength)})
                          {out.savedToStockMind ? " ✓ Saved" : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
