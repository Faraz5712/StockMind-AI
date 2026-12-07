import type {
  AssetRecord,
  MarketplaceAssessment,
  MarketplaceRuleResult,
  MetadataSet,
} from "../types";

export interface MarketplaceProfile {
  id: string;
  name: string;
  ruleVersion: string;
  sourceUrl: string;
  portalUrl: string;
  lastVerifiedDate: string;
  acceptedMimeTypes: string[];
  minMegapixels: number | null;
  maxFileSizeMb: number;
  titleMaxLength: number;
  descriptionMaxLength: number | null;
  minKeywords: number;
  maxKeywords: number;
  requiresAiDisclosure: boolean;
  capabilities: {
    publicSearchApi: "yes" | "no" | "partial" | "unknown";
    reverseImageSearch: "yes" | "no" | "partial" | "unknown";
    contributorUploadApi: "yes" | "no" | "partial" | "unknown";
    salesDataApi: "yes" | "no" | "partial" | "unknown";
    publicTrends: "yes" | "no" | "partial" | "unknown";
  };
  notes: string;
}

export const MARKETPLACE_PROFILES: MarketplaceProfile[] = [
  {
    id: "adobe_stock",
    name: "Adobe Stock",
    ruleVersion: "2026.01",
    sourceUrl: "https://helpx.adobe.com/stock/contributor/help/file-requirements.html",
    portalUrl: "https://contributor.stock.adobe.com/",
    lastVerifiedDate: "2026-01-15",
    acceptedMimeTypes: ["image/jpeg", "image/svg+xml", "application/postscript", "application/pdf"],
    minMegapixels: 4.0,
    maxFileSizeMb: 45,
    titleMaxLength: 200,
    descriptionMaxLength: null,
    minKeywords: 5,
    maxKeywords: 49,
    requiresAiDisclosure: true,
    capabilities: {
      publicSearchApi: "yes",
      reverseImageSearch: "partial",
      contributorUploadApi: "no",
      salesDataApi: "no",
      publicTrends: "partial",
    },
    notes: "Requires Generative AI checkbox disclosure; PNG is generally not accepted for standard photos (JPEG/EPS/AI/SVG).",
  },
  {
    id: "shutterstock",
    name: "Shutterstock",
    ruleVersion: "2026.01",
    sourceUrl: "https://support.submit.shutterstock.com/s/article/Image-Technical-Requirements",
    portalUrl: "https://submit.shutterstock.com/",
    lastVerifiedDate: "2026-01-15",
    acceptedMimeTypes: ["image/jpeg", "application/postscript"],
    minMegapixels: 4.0,
    maxFileSizeMb: 50,
    titleMaxLength: 200,
    descriptionMaxLength: 200,
    minKeywords: 7,
    maxKeywords: 50,
    requiresAiDisclosure: true,
    capabilities: {
      publicSearchApi: "yes",
      reverseImageSearch: "partial",
      contributorUploadApi: "partial",
      salesDataApi: "partial",
      publicTrends: "partial",
    },
    notes: "Restricts AI-generated content per contributor policy; vectors typically require EPS format.",
  },
  {
    id: "freepik",
    name: "Freepik",
    ruleVersion: "2026.01",
    sourceUrl: "https://support.freepik.com/s/article/Technical-requirements-for-vectors-and-photos",
    portalUrl: "https://contributor.freepik.com/",
    lastVerifiedDate: "2026-01-15",
    acceptedMimeTypes: ["image/jpeg", "image/png", "image/svg+xml", "application/postscript"],
    minMegapixels: 4.0,
    maxFileSizeMb: 80,
    titleMaxLength: 100,
    descriptionMaxLength: null,
    minKeywords: 5,
    maxKeywords: 50,
    requiresAiDisclosure: true,
    capabilities: {
      publicSearchApi: "yes",
      reverseImageSearch: "no",
      contributorUploadApi: "no",
      salesDataApi: "no",
      publicTrends: "partial",
    },
    notes: "Accepts JPEG/PNG (for isolated/alpha assets) and EPS/SVG vectors with preview.",
  },
  {
    id: "vecteezy",
    name: "Vecteezy",
    ruleVersion: "2026.01",
    sourceUrl: "https://www.vecteezy.com/contributors/guidelines",
    portalUrl: "https://www.vecteezy.com/contributors",
    lastVerifiedDate: "2026-01-15",
    acceptedMimeTypes: ["image/jpeg", "image/png", "image/svg+xml", "application/postscript"],
    minMegapixels: 4.0,
    maxFileSizeMb: 50,
    titleMaxLength: 120,
    descriptionMaxLength: 500,
    minKeywords: 5,
    maxKeywords: 50,
    requiresAiDisclosure: true,
    capabilities: {
      publicSearchApi: "no",
      reverseImageSearch: "no",
      contributorUploadApi: "no",
      salesDataApi: "no",
      publicTrends: "no",
    },
    notes: "Supports JPEG, PNG, SVG, and EPS. Requires AI-generated disclosure when applicable.",
  },
  {
    id: "istock",
    name: "iStock / Getty",
    ruleVersion: "2026.01",
    sourceUrl: "https://contributors.gettyimages.com/article_public.aspx?article_id=4052",
    portalUrl: "https://esp.gettyimages.com/",
    lastVerifiedDate: "2026-01-15",
    acceptedMimeTypes: ["image/jpeg", "application/postscript"],
    minMegapixels: 4.0,
    maxFileSizeMb: 50,
    titleMaxLength: 200,
    descriptionMaxLength: 200,
    minKeywords: 5,
    maxKeywords: 50,
    requiresAiDisclosure: true,
    capabilities: {
      publicSearchApi: "partial",
      reverseImageSearch: "no",
      contributorUploadApi: "partial",
      salesDataApi: "no",
      publicTrends: "partial",
    },
    notes: "Strict controlled vocabulary for keywords and strict generative AI restrictions.",
  },
  {
    id: "dreamstime",
    name: "Dreamstime",
    ruleVersion: "2026.01",
    sourceUrl: "https://www.dreamstime.com/faq-upload",
    portalUrl: "https://www.dreamstime.com/upload",
    lastVerifiedDate: "2026-01-15",
    acceptedMimeTypes: ["image/jpeg", "image/png", "application/postscript"],
    minMegapixels: 3.0,
    maxFileSizeMb: 50,
    titleMaxLength: 120,
    descriptionMaxLength: 500,
    minKeywords: 5,
    maxKeywords: 50,
    requiresAiDisclosure: true,
    capabilities: {
      publicSearchApi: "no",
      reverseImageSearch: "no",
      contributorUploadApi: "no",
      salesDataApi: "no",
      publicTrends: "no",
    },
    notes: "Minimum 3 MP for photos; requires AI disclosure flag.",
  },
];

export function getMarketplaceProfile(id: string): MarketplaceProfile | undefined {
  return MARKETPLACE_PROFILES.find((p) => p.id === id);
}

export function validateMetadataForMarketplace(
  profile: MarketplaceProfile,
  title: string,
  description: string,
  keywords: string[]
): { status: "valid" | "warnings" | "invalid"; issues: string[] } {
  const issues: string[] = [];
  let hasInvalid = false;

  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    issues.push("Title is required.");
    hasInvalid = true;
  } else if (trimmedTitle.length > profile.titleMaxLength) {
    issues.push(`Title exceeds ${profile.name} limit (${trimmedTitle.length}/${profile.titleMaxLength} chars).`);
    hasInvalid = true;
  }

  if (profile.descriptionMaxLength && description.trim().length > profile.descriptionMaxLength) {
    issues.push(
      `Description exceeds ${profile.name} limit (${description.trim().length}/${profile.descriptionMaxLength} chars).`
    );
    hasInvalid = true;
  }

  const normalized = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  const unique = new Set(normalized);
  if (unique.size !== normalized.length) {
    issues.push("Duplicate keywords detected; remove duplicates before export.");
  }

  if (unique.size < profile.minKeywords) {
    issues.push(`At least ${profile.minKeywords} unique keywords recommended (${unique.size} present).`);
    hasInvalid = true;
  }
  if (unique.size > profile.maxKeywords) {
    issues.push(`Too many keywords for ${profile.name} (${unique.size}/${profile.maxKeywords} max).`);
    hasInvalid = true;
  }

  return {
    status: hasInvalid ? "invalid" : issues.length > 0 ? "warnings" : "valid",
    issues,
  };
}

export function evaluateMarketplaceReadiness(
  asset: AssetRecord,
  profile: MarketplaceProfile,
  metadata?: MetadataSet | null
): Omit<MarketplaceAssessment, "id"> {
  const results: MarketplaceRuleResult[] = [];
  const now = new Date().toISOString();

  // 1. Format check
  const formatSupported = profile.acceptedMimeTypes.includes(asset.detectedMime);
  results.push({
    ruleId: "file_format",
    name: "Accepted File Format",
    status: formatSupported ? "passed" : "failed",
    dataClass: "Verified",
    evidence: `Detected ${asset.detectedMime}; ${profile.name} accepts ${profile.acceptedMimeTypes.join(", ")}.`,
    recommendation: formatSupported
      ? null
      : `Export a compatible derivative format for ${profile.name} (do not overwrite your original).`,
  });

  // 2. File size check
  const sizeMb = asset.fileSizeBytes / (1024 * 1024);
  const sizeOk = sizeMb <= profile.maxFileSizeMb;
  results.push({
    ruleId: "file_size",
    name: `Max File Size (${profile.maxFileSizeMb} MB)`,
    status: sizeOk ? "passed" : "failed",
    dataClass: "Verified",
    evidence: `File size is ${sizeMb.toFixed(2)} MB.`,
    recommendation: sizeOk ? null : `Compress or optimize a derivative below ${profile.maxFileSizeMb} MB.`,
  });

  // 3. Resolution check (raster only)
  if (asset.assetKind === "raster" && profile.minMegapixels !== null) {
    if (asset.megapixels === null) {
      results.push({
        ruleId: "min_megapixels",
        name: `Minimum Resolution (${profile.minMegapixels} MP)`,
        status: "unknown",
        dataClass: "Unknown",
        evidence: "Image dimensions could not be decoded.",
        recommendation: "Verify image dimensions manually.",
      });
    } else {
      const mpOk = asset.megapixels >= profile.minMegapixels;
      results.push({
        ruleId: "min_megapixels",
        name: `Minimum Resolution (${profile.minMegapixels} MP)`,
        status: mpOk ? "passed" : "failed",
        dataClass: "Verified",
        evidence: `Measured ${asset.megapixels} MP (${asset.width}x${asset.height}).`,
        recommendation: mpOk
          ? null
          : `Requires at least ${profile.minMegapixels} MP for ${profile.name}.`,
      });
    }
  }

  // 4. Metadata validation
  if (!metadata) {
    results.push({
      ruleId: "metadata_completeness",
      name: "Marketplace Metadata Validation",
      status: "warning",
      dataClass: "Verified",
      evidence: "No metadata set saved for this marketplace yet.",
      recommendation: "Generate and review metadata in Metadata Studio.",
    });
  } else {
    const metaCheck = validateMetadataForMarketplace(
      profile,
      metadata.title,
      metadata.description,
      metadata.keywords
    );
    results.push({
      ruleId: "metadata_completeness",
      name: "Marketplace Metadata Validation",
      status:
        metaCheck.status === "valid"
          ? "passed"
          : metaCheck.status === "warnings"
          ? "warning"
          : "failed",
      dataClass: "Verified",
      evidence:
        metaCheck.issues.length > 0
          ? metaCheck.issues.join(" ")
          : `Title (${metadata.title.length} chars) and ${metadata.keywords.length} keywords within limits.`,
      recommendation:
        metaCheck.issues.length > 0 ? "Fix metadata issues in Metadata Studio." : null,
    });
  }

  // 5. Release / Legal compliance (always unknown unless user supplies release records)
  results.push({
    ruleId: "model_property_release",
    name: "Model / Property Release & IP Clearance",
    status: "unknown",
    dataClass: "Unknown",
    evidence:
      "Automated inspection cannot verify signed model/property releases or legal copyright clearance.",
    recommendation:
      "Confirm manually that recognizable faces, private property, or trademarks have appropriate releases or editorial framing.",
  });

  const passedCount = results.filter((r) => r.status === "passed").length;
  const failedCount = results.filter((r) => r.status === "failed").length;
  const warningCount = results.filter((r) => r.status === "warning").length;
  const unknownCount = results.filter((r) => r.status === "unknown").length;

  const determinable = passedCount + failedCount + warningCount;
  const readinessScore =
    determinable > 0
      ? Math.round(((passedCount + warningCount * 0.5) / determinable) * 100)
      : null;

  let status: MarketplaceAssessment["status"] = "Ready for user review";
  if (determinable === 0) {
    status = "Insufficient data";
  } else if (failedCount >= 2 || (readinessScore !== null && readinessScore < 50)) {
    status = "High risk";
  } else if (failedCount > 0 || warningCount > 0) {
    status = "Needs fixes";
  }

  return {
    assetId: asset.id,
    marketplaceId: profile.id,
    marketplaceName: profile.name,
    ruleVersion: profile.ruleVersion,
    sourceUrl: profile.sourceUrl,
    lastVerifiedDate: profile.lastVerifiedDate,
    readinessScore,
    status,
    passedCount,
    failedCount,
    warningCount,
    unknownCount,
    results,
    evaluatedAt: now,
  };
}
