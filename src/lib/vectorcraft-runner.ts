import {
  createRasterExportRequest,
  readVectorCraftArtboardSize,
  type RasterBackground,
  type RasterSizingMode,
} from "./vectorcraft-export";
import {
  buildBatchOutputFilename,
  computePlacementBounds,
  isRasterFormat,
  validateArtboardConfig,
  VECTORCRAFT_LIMITS,
  type ArtboardUnit,
  type BatchExportFormat,
  type BatchWorkflowKind,
  type PlacementMode,
} from "./vectorcraft-batch";

export interface VectorCraftEditorApi {
  openFile(filename: string, bytes: Uint8Array): boolean;
  execute(command: string, params?: Record<string, unknown>): Promise<unknown>;
  captureDownloads(enabled: boolean): void;
  files(): Array<{ path: string; size: number }>;
  readFile(filename: string): Uint8Array;
  inspect(): Promise<unknown>;
}

export interface VectorCraftPipelineOptions {
  api: VectorCraftEditorApi;
  filename: string;
  sourceBytes: Uint8Array;
  artboardWidth: number;
  artboardHeight: number;
  artboardUnit: ArtboardUnit;
  placementMode: PlacementMode;
  workflowKind: BatchWorkflowKind;
  tracePreset?: string;
  savedActionSet?: { name: string; rawVcactions: string } | null;
  savedActionName?: string;
  skipActionSetLoad?: boolean;
  keepDocumentOpen?: boolean;
  preserveBaseName?: boolean;
  formats: BatchExportFormat[];
  rasterOptions?: {
    sizingMode: RasterSizingMode;
    width: number;
    height: number;
    ppi: number;
    quality: number;
    background: RasterBackground;
  };
  onStage?: (stage: string) => void;
}

export interface VectorCraftPipelineOutput {
  filename: string;
  format: BatchExportFormat;
  bytes: Uint8Array;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function prepareVectorCraftActionSetForPlayback(rawVcactions: string): string {
  const trimmed = rawVcactions.trim();
  if (!trimmed.startsWith("{")) return rawVcactions;

  const actionSet: unknown = JSON.parse(trimmed);
  let changed = false;
  const removeRecordedObjectIds = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(removeRecordedObjectIds);
      return;
    }
    if (!value || typeof value !== "object") return;

    const record = value as Record<string, unknown>;
    if (record.command === "object.transform" && record.params && typeof record.params === "object") {
      const params = record.params as Record<string, unknown>;
      if (Object.hasOwn(params, "ids")) {
        delete params.ids;
        changed = true;
      }
    }
    Object.values(record).forEach(removeRecordedObjectIds);
  };
  removeRecordedObjectIds(actionSet);

  return changed ? JSON.stringify(actionSet) : rawVcactions;
}

export async function runVectorCraftDocumentPipeline(
  opts: VectorCraftPipelineOptions
): Promise<VectorCraftPipelineOutput[]> {
  const { api, filename, sourceBytes, formats, onStage } = opts;
  const abCfg = validateArtboardConfig({
    width: opts.artboardWidth,
    height: opts.artboardHeight,
    unit: opts.artboardUnit,
    placement: opts.placementMode,
  });

  if (sourceBytes.byteLength > VECTORCRAFT_LIMITS.maxFileBytes) {
    throw new Error("File exceeds VectorCraft's 50 MB transfer limit.");
  }

  onStage?.("Setting up artboard…");
  await api.execute("file.new", {
    name: filename.replace(/\.[^.]+$/, "") || "batch-doc",
    width: opts.artboardWidth,
    height: opts.artboardHeight,
    units: opts.artboardUnit,
  });

  try {
    const inspectionBefore = await api.execute("document.inspect");
    const artboardSize = readVectorCraftArtboardSize(inspectionBefore, 0);

    onStage?.("Placing artwork…");
    const dataBase64 = bytesToBase64(sourceBytes);
    let placedInfo: { width?: number; height?: number } | null = null;
    try {
      placedInfo = (await api.execute("file.place.info", {
        name: filename,
        dataBase64,
      })) as { width?: number; height?: number };
    } catch {
      placedInfo = null;
    }

    await api.execute("file.place", {
      name: filename,
      dataBase64,
      link: false,
    });

    onStage?.(`Aligning (${opts.placementMode})…`);
    const itemW =
      typeof placedInfo?.width === "number" && placedInfo.width > 0
        ? placedInfo.width
        : abCfg.widthPt;
    const itemH =
      typeof placedInfo?.height === "number" && placedInfo.height > 0
        ? placedInfo.height
        : abCfg.heightPt;

    const bounds = computePlacementBounds({
      artboardWidthPt: artboardSize.width,
      artboardHeightPt: artboardSize.height,
      itemWidthPt: itemW,
      itemHeightPt: itemH,
      mode: opts.placementMode,
    });

    if (bounds.shouldResize) {
      await api.execute("object.setBounds", {
        width: bounds.targetWidthPt,
        height: bounds.targetHeightPt,
        proportional: false,
        reference: 4,
      });
    }
    await api.execute("object.align", {
      horizontal: "center",
      vertical: "center",
      to: "artboard",
    });

    let actionLabel = "batch";
    const tracePreset = opts.tracePreset || "6 Colors";
    if (opts.workflowKind === "image_trace_expand") {
      actionLabel = `trace-${tracePreset}`;
      onStage?.(`Image Trace & Expand (${tracePreset})…`);
      await api.execute("select.all");
      await api.execute("imageTrace.makeAndExpand", { preset: tracePreset });
    } else if (opts.workflowKind === "image_trace") {
      actionLabel = `trace-${tracePreset}`;
      onStage?.(`Image Trace (${tracePreset})…`);
      await api.execute("select.all");
      await api.execute("imageTrace.make", { preset: tracePreset });
    } else if (opts.workflowKind === "expand_artwork") {
      actionLabel = "expand";
      onStage?.("Expanding artwork…");
      await api.execute("select.all");
      await api.execute("object.expand", { immediate: true });
    } else if (opts.workflowKind === "saved_action") {
      if (!opts.savedActionName) {
        throw new Error("Select a saved VectorCraft action first.");
      }
      actionLabel = opts.savedActionName;
      onStage?.(`Running action "${opts.savedActionName}"…`);
      if (opts.savedActionSet?.rawVcactions && !opts.skipActionSetLoad) {
        await api.execute("ui.actionSet.replace", {
          data: prepareVectorCraftActionSetForPlayback(opts.savedActionSet.rawVcactions),
        });
      }
      try {
        await api.execute("select.all");
      } catch {
        // Ignore if document has no selectable objects yet
      }
      try {
        await api.execute("ui.action.play", {
          action: opts.savedActionName,
          ...(opts.savedActionSet?.name ? { set: opts.savedActionSet.name } : {}),
        });
      } catch {
        // Fallback: play by action name across any set in Actions panel (handles renamed "Set 2" duplicates)
        await api.execute("ui.action.play", { action: opts.savedActionName });
      }
    }

    const outputs: VectorCraftPipelineOutput[] = [];
    for (const fmt of formats) {
      onStage?.(`Exporting ${fmt.toUpperCase()}…`);
      let outBase64: string | undefined;

      if (isRasterFormat(fmt)) {
        const ro = opts.rasterOptions || {
          sizingMode: "dimensions" as const,
          width: 2400,
          height: 2400,
          ppi: 300,
          quality: 90,
          background: "transparent" as const,
        };
        const req = createRasterExportRequest({
          artboardIndex: 0,
          artboardSize,
          format: fmt,
          sizingMode: ro.sizingMode,
          width: ro.width,
          height: ro.height,
          ppi: ro.ppi,
          quality: ro.quality,
          background: ro.background,
        });
        const res = (await api.execute(req.command, req.params)) as {
          files?: Array<{ dataBase64?: string }>;
        };
        outBase64 = res?.files?.[0]?.dataBase64;
      } else {
        const res = (await api.execute("document.export", {
          format: fmt,
          artboard: 0,
          useArtboards: true,
        })) as { dataBase64?: string };
        outBase64 = res?.dataBase64;
      }

      if (!outBase64) {
        throw new Error(`VectorCraft did not return ${fmt.toUpperCase()} bytes.`);
      }
      const outBytes = base64ToBytes(outBase64);
      if (outBytes.byteLength > VECTORCRAFT_LIMITS.maxFileBytes) {
        throw new Error(`${fmt.toUpperCase()} export exceeds StockMind's 50 MB limit.`);
      }

      outputs.push({
        filename: buildBatchOutputFilename({
          originalFilename: filename,
          actionLabel,
          format: fmt,
          index: 0,
          preserveBaseName: opts.preserveBaseName ?? true,
        }),
        format: fmt,
        bytes: outBytes,
      });
    }

    return outputs;
  } finally {
    if (!opts.keepDocumentOpen) {
      try {
        await api.execute("file.close");
      } catch {
        // Ignore close error if document failed before opening
      }
    }
  }
}

export async function extractVcActionsFromEditor(
  api: VectorCraftEditorApi
): Promise<{ rawText: string; filename: string } | null> {
  api.captureDownloads(true);
  try {
    const beforeFiles = new Set(api.files().map((f) => f.path));
    // Try saving set 0 via captureDownloads first, then fallback to explicit path in virtual FS
    let res: unknown = null;
    try {
      res = await api.execute("ui.actionSet.save", { set: 0 });
    } catch {
      res = null;
    }

    const resObj = res as { dataBase64?: string; data?: string; name?: string } | null;
    if (typeof resObj?.data === "string" && resObj.data.trim()) {
      return { rawText: resObj.data, filename: resObj.name || "actions.vcactions" };
    }
    if (typeof resObj?.dataBase64 === "string" && resObj.dataBase64.trim()) {
      const bytes = base64ToBytes(resObj.dataBase64);
      return {
        rawText: new TextDecoder().decode(bytes),
        filename: resObj.name || "actions.vcactions",
      };
    }

    let afterFiles = api.files();
    let vcFile =
      afterFiles.find((f) => f.path.endsWith(".vcactions") && !beforeFiles.has(f.path)) ||
      afterFiles.find((f) => f.path.endsWith(".vcactions"));

    if (!vcFile) {
      try {
        await api.execute("ui.actionSet.save", {
          set: 0,
          path: "stockmind-synced.vcactions",
        });
        afterFiles = api.files();
        vcFile = afterFiles.find((f) => f.path.endsWith(".vcactions"));
      } catch {
        vcFile = undefined;
      }
    }

    if (!vcFile) return null;
    const rawBytes = api.readFile(vcFile.path);
    return {
      rawText: new TextDecoder().decode(rawBytes),
      filename: vcFile.path,
    };
  } finally {
    api.captureDownloads(false);
  }
}
