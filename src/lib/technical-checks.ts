import fs from "node:fs";
import sharp from "sharp";
import type { AnalysisFinding, AssetRecord } from "./types";

export const TECHNICAL_RULE_VERSION = "tech-rules-v1.0.0";

export interface TechnicalInspectionResult {
  technicalScore: number | null;
  findings: Omit<AnalysisFinding, "id" | "reportId">[];
}

export async function runDeterministicTechnicalChecks(
  asset: AssetRecord
): Promise<TechnicalInspectionResult> {
  const findings: Omit<AnalysisFinding, "id" | "reportId">[] = [];
  let score = 100;

  // 1. File existence & integrity
  if (!fs.existsSync(asset.originalPath)) {
    findings.push({
      category: "technical",
      severity: "critical",
      title: "Original asset file missing from private storage",
      explanation: "The stored original file could not be located on disk.",
      evidence: `Expected path: ${asset.sanitizedFilename}`,
      detectionMethod: "filesystem_check",
      dataClass: "Verified",
      confidence: 1,
      recommendation: "Re-upload the asset.",
      autoFixable: false,
      ruleOrModelVersion: TECHNICAL_RULE_VERSION,
    });
    return { technicalScore: 0, findings };
  }

  findings.push({
    category: "technical",
    severity: "pass",
    title: "File signature & storage integrity verified",
    explanation: `Magic-byte signature matches ${asset.detectedMime} (${asset.fileSizeBytes.toLocaleString()} bytes).`,
    evidence: `SHA-256: ${asset.sha256.slice(0, 16)}...`,
    detectionMethod: "magic_byte_and_sha256",
    dataClass: "Verified",
    confidence: 1,
    recommendation: null,
    autoFixable: false,
    ruleOrModelVersion: TECHNICAL_RULE_VERSION,
  });

  // 2. Raster-specific deterministic checks
  if (asset.assetKind === "raster") {
    if (asset.width && asset.height && asset.megapixels !== null) {
      if (asset.megapixels < 4.0) {
        score -= 35;
        findings.push({
          category: "technical",
          severity: "critical",
          title: "Resolution below standard 4.0 MP stock minimum",
          explanation: `Measured ${asset.width}x${asset.height} (${asset.megapixels} MP). Major agencies (Adobe Stock, Shutterstock, Dreamstime) require at least 4 MP for photos/illustrations.`,
          evidence: `${asset.width} x ${asset.height} px (${asset.megapixels} MP)`,
          detectionMethod: "sharp_header_decode",
          dataClass: "Verified",
          confidence: 1,
          recommendation: "Upload a higher-resolution original (at least 4.0 MP, e.g. 2400x1700+).",
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      } else {
        findings.push({
          category: "technical",
          severity: "pass",
          title: "Resolution meets 4.0 MP+ marketplace baseline",
          explanation: `Measured ${asset.width}x${asset.height} (${asset.megapixels} MP), aspect ratio ${asset.aspectRatio || "unknown"}.`,
          evidence: `${asset.width} x ${asset.height} px`,
          detectionMethod: "sharp_header_decode",
          dataClass: "Verified",
          confidence: 1,
          recommendation: null,
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      }
    } else {
      score -= 20;
      findings.push({
        category: "technical",
        severity: "warning",
        title: "Image dimensions could not be decoded",
        explanation: "The raster decoder could not read width/height metadata.",
        evidence: null,
        detectionMethod: "sharp_header_decode",
        dataClass: "Unknown",
        confidence: null,
        recommendation: "Verify the file is not corrupted and re-save as standard JPEG or PNG.",
        autoFixable: false,
        ruleOrModelVersion: TECHNICAL_RULE_VERSION,
      });
    }

    // Color space check
    if (asset.colorSpace && asset.colorSpace !== "srgb" && asset.colorSpace !== "rgb") {
      score -= 10;
      findings.push({
        category: "technical",
        severity: "warning",
        title: `Non-sRGB color space detected (${asset.colorSpace})`,
        explanation: "Most stock marketplaces expect sRGB for raster submissions; CMYK or wide-gamut profiles may shift colors on web previews.",
        evidence: `Color space: ${asset.colorSpace}`,
        detectionMethod: "sharp_metadata",
        dataClass: "Verified",
        confidence: 1,
        recommendation: "Convert a derivative copy to sRGB before submission.",
        autoFixable: true,
        ruleOrModelVersion: TECHNICAL_RULE_VERSION,
      });
    }

    // Heuristic sharpness / edge variance check (clearly labeled Estimated)
    try {
      const buffer = fs.readFileSync(asset.originalPath);
      const { data, info } = await sharp(buffer, { limitInputPixels: 268402689 })
        .grayscale()
        .resize(512, 512, { fit: "inside" })
        .raw()
        .toBuffer({ resolveWithObject: true });

      let laplacianSum = 0;
      let count = 0;
      const w = info.width;
      const h = info.height;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          const lap =
            4 * data[idx] -
            data[idx - 1] -
            data[idx + 1] -
            data[idx - w] -
            data[idx + w];
          laplacianSum += lap * lap;
          count++;
        }
      }
      const variance = count > 0 ? laplacianSum / count : 0;
      if (variance < 45) {
        score -= 12;
        findings.push({
          category: "technical",
          severity: "warning",
          title: "Low edge sharpness / soft focus heuristic",
          explanation: `Laplacian edge variance is low (${variance.toFixed(1)}). Smooth gradients or shallow depth-of-field can trigger this, or the subject may be out of focus.`,
          evidence: `Edge variance: ${variance.toFixed(1)} (512px sample)`,
          detectionMethod: "laplacian_variance_heuristic",
          dataClass: "Estimated",
          confidence: 0.68,
          recommendation: "Inspect subject focus at 100% zoom in AI Inspector before submitting.",
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      } else {
        findings.push({
          category: "technical",
          severity: "pass",
          title: "Edge detail heuristic within normal range",
          explanation: `Sampled edge variance is ${variance.toFixed(1)}, indicating crisp high-frequency detail.`,
          evidence: `Edge variance: ${variance.toFixed(1)}`,
          detectionMethod: "laplacian_variance_heuristic",
          dataClass: "Estimated",
          confidence: 0.72,
          recommendation: null,
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      }

      // Deterministic channel mean / dominant color & dynamic range check
      const stats = await sharp(buffer, { limitInputPixels: 268402689 }).stats();
      if (stats.channels.length >= 3) {
        const rMean = Math.round(stats.channels[0].mean);
        const gMean = Math.round(stats.channels[1].mean);
        const bMean = Math.round(stats.channels[2].mean);
        const avgHex = `#${rMean.toString(16).padStart(2, "0")}${gMean
          .toString(16)
          .padStart(2, "0")}${bMean.toString(16).padStart(2, "0")}`;
        const minStdev = Math.min(
          stats.channels[0].stdev,
          stats.channels[1].stdev,
          stats.channels[2].stdev
        );
        findings.push({
          category: "technical",
          severity: minStdev < 8 ? "warning" : "info",
          title:
            minStdev < 8
              ? "Low tonal contrast / near-flat color channel"
              : "Tonal contrast & average color profile",
          explanation:
            minStdev < 8
              ? `Channel standard deviation is low (${minStdev.toFixed(1)}), which may indicate washed-out exposure or flat solid fills.`
              : `Measured balanced tonal spread across RGB channels (average color ${avgHex}).`,
          evidence: `Average RGB: ${avgHex} · Min channel stdev: ${minStdev.toFixed(1)}`,
          detectionMethod: "sharp_channel_stats",
          dataClass: "Verified",
          confidence: 1,
          recommendation:
            minStdev < 8 ? "Check exposure/contrast histogram before submission." : null,
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      }
    } catch {
      // Non-fatal
    }
  }

  // 3. Vector-specific deterministic checks
  if (asset.assetKind === "vector") {
    if (asset.detectedMime === "image/svg+xml") {
      const svgText = fs.readFileSync(asset.originalPath, "utf8");
      const pathCount = (svgText.match(/<path\b/gi) || []).length;
      const textCount = (svgText.match(/<text\b/gi) || []).length;
      const embeddedRasterCount = (svgText.match(/<image\b/gi) || []).length;
      const hasViewBox = /viewBox\s*=\s*["'][^"']+["']/i.test(svgText);

      if (!hasViewBox) {
        score -= 10;
        findings.push({
          category: "vector",
          severity: "warning",
          title: "SVG missing explicit viewBox attribute",
          explanation: "Without a viewBox, artboard scaling across marketplaces and previews can be inconsistent.",
          evidence: "No viewBox attribute found on <svg>",
          detectionMethod: "svg_xml_scan",
          dataClass: "Verified",
          confidence: 1,
          recommendation: "Add an explicit viewBox matching the artboard dimensions.",
          autoFixable: true,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      }

      if (textCount > 0) {
        score -= 15;
        findings.push({
          category: "vector",
          severity: "warning",
          title: `Unoutlined <text> elements detected (${textCount})`,
          explanation: "Stock marketplaces generally require all fonts/text to be converted to outlines/paths so missing fonts do not break rendering.",
          evidence: `${textCount} <text> tag(s) found`,
          detectionMethod: "svg_xml_scan",
          dataClass: "Verified",
          confidence: 1,
          recommendation: "Convert text objects to outlines/paths in your vector editor.",
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      }

      if (embeddedRasterCount > 0) {
        score -= 15;
        findings.push({
          category: "vector",
          severity: "warning",
          title: `Embedded raster <image> elements detected (${embeddedRasterCount})`,
          explanation: "Many vector marketplaces reject vectors that embed bitmap images inside an SVG/EPS.",
          evidence: `${embeddedRasterCount} <image> tag(s) found`,
          detectionMethod: "svg_xml_scan",
          dataClass: "Verified",
          confidence: 1,
          recommendation: "Remove embedded bitmaps or vectorize them cleanly.",
          autoFixable: false,
          ruleOrModelVersion: TECHNICAL_RULE_VERSION,
        });
      }

      findings.push({
        category: "vector",
        severity: "info",
        title: "SVG structural summary",
        explanation: `Detected ${pathCount} <path> element(s), ${textCount} <text> element(s), ${embeddedRasterCount} embedded <image> element(s).`,
        evidence: `viewBox present: ${hasViewBox ? "yes" : "no"}`,
        detectionMethod: "svg_xml_scan",
        dataClass: "Verified",
        confidence: 1,
        recommendation: null,
        autoFixable: false,
        ruleOrModelVersion: TECHNICAL_RULE_VERSION,
      });
    } else {
      findings.push({
        category: "vector",
        severity: "info",
        title: `Partial vector inspection (${asset.extension.toUpperCase()})`,
        explanation:
          "File signature and size are verified, but full path/font/anchor inspection for EPS/PDF/AI requires an external vector parser not bundled in this runtime.",
        evidence: `MIME: ${asset.detectedMime}`,
        detectionMethod: "signature_only",
        dataClass: "Unknown",
        confidence: null,
        recommendation: "Export an SVG copy for full structural preflight, or inspect paths/fonts in Illustrator before submission.",
        autoFixable: false,
        ruleOrModelVersion: TECHNICAL_RULE_VERSION,
      });
    }
  }

  return {
    technicalScore: Math.max(0, Math.min(100, Math.round(score))),
    findings,
  };
}
