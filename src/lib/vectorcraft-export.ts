export type RasterExportFormat = "png" | "jpg" | "webp";
export type RasterSizingMode = "dimensions" | "resolution";
export type RasterBackground = "transparent" | "white" | "black";

export interface ArtboardSize {
  width: number;
  height: number;
}

export interface RasterExportRequest {
  command: "document.exportForScreens";
  params: {
    artboard: number;
    formats: Array<{
      format: RasterExportFormat;
      width?: number;
      height?: number;
      ppi?: number;
      quality?: number;
      lossless?: boolean;
      background: RasterBackground;
    }>;
  };
  pixelWidth: number;
  pixelHeight: number;
}

const MAX_RASTER_SIDE = 32_768;
const MAX_RASTER_PIXELS = 25_000_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readVectorCraftArtboardSize(
  inspection: unknown,
  artboardIndex: number
): ArtboardSize {
  if (!Number.isInteger(artboardIndex) || artboardIndex < 0 || !isRecord(inspection)) {
    throw new Error("VectorCraft returned invalid artboard information.");
  }
  const artboards = inspection.artboards;
  const artboard = Array.isArray(artboards) ? artboards[artboardIndex] : undefined;
  if (
    !isRecord(artboard) ||
    typeof artboard.width !== "number" ||
    typeof artboard.height !== "number" ||
    !Number.isFinite(artboard.width) ||
    !Number.isFinite(artboard.height) ||
    artboard.width <= 0 ||
    artboard.height <= 0
  ) {
    throw new Error("The selected VectorCraft artboard does not exist or has no usable dimensions.");
  }
  return { width: artboard.width, height: artboard.height };
}

export function createRasterExportRequest({
  artboardIndex,
  artboardSize,
  format,
  sizingMode,
  width,
  height,
  ppi,
  quality,
  background,
}: {
  artboardIndex: number;
  artboardSize: ArtboardSize;
  format: RasterExportFormat;
  sizingMode: RasterSizingMode;
  width: number;
  height: number;
  ppi: number;
  quality: number;
  background: RasterBackground;
}): RasterExportRequest {
  if (!Number.isInteger(artboardIndex) || artboardIndex < 0) {
    throw new Error("Artboard index must be a non-negative integer.");
  }
  if (
    !Number.isFinite(artboardSize.width) ||
    !Number.isFinite(artboardSize.height) ||
    artboardSize.width <= 0 ||
    artboardSize.height <= 0
  ) {
    throw new Error("The selected VectorCraft artboard has no usable dimensions.");
  }

  const formatOptions: RasterExportRequest["params"]["formats"][number] = {
    format,
    background,
  };
  let scale: number;

  if (sizingMode === "dimensions") {
    if (!Number.isInteger(width) || width < 1 || width > MAX_RASTER_SIDE) {
      throw new Error(`Raster width must be an integer from 1 to ${MAX_RASTER_SIDE} pixels.`);
    }
    if (!Number.isInteger(height) || height < 1 || height > MAX_RASTER_SIDE) {
      throw new Error(`Raster height must be an integer from 1 to ${MAX_RASTER_SIDE} pixels.`);
    }

    const widthScale = width / artboardSize.width;
    const heightScale = height / artboardSize.height;
    scale = Math.min(widthScale, heightScale);
    if (widthScale <= heightScale) formatOptions.width = width;
    else formatOptions.height = height;
  } else {
    if (!Number.isInteger(ppi) || ppi < 1 || ppi > 2400) {
      throw new Error("Resolution must be an integer from 1 to 2400 PPI.");
    }
    scale = ppi / 72;
    formatOptions.ppi = ppi;
  }

  if (scale < 0.01 || scale > 64) {
    throw new Error("The requested raster dimensions are outside VectorCraft's supported scale range.");
  }

  const pixelWidth = Math.max(1, Math.round(artboardSize.width * scale));
  const pixelHeight = Math.max(1, Math.round(artboardSize.height * scale));
  if (
    pixelWidth > MAX_RASTER_SIDE ||
    pixelHeight > MAX_RASTER_SIDE ||
    pixelWidth * pixelHeight > MAX_RASTER_PIXELS
  ) {
    throw new Error("The raster export exceeds the 32,768-pixel side or 25-megapixel safety limit.");
  }

  if (format === "jpg" || format === "webp") {
    if (!Number.isInteger(quality) || quality < 0 || quality > 100) {
      throw new Error("Export quality must be an integer from 0 to 100.");
    }
    formatOptions.quality = quality;
    if (format === "webp") formatOptions.lossless = false;
  }

  return {
    command: "document.exportForScreens",
    params: { artboard: artboardIndex, formats: [formatOptions] },
    pixelWidth,
    pixelHeight,
  };
}
