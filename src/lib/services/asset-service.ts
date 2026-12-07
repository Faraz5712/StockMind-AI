import fs from "node:fs";
import { getDb, logAuditEvent } from "../db";
import {
  analyzeAssetWithGroq,
  autoFixIssuesWithGroq,
  generateMetadataWithGroq,
} from "../ai/groq-provider";
import {
  MARKETPLACE_PROFILES,
  evaluateMarketplaceReadiness,
  getMarketplaceProfile,
  validateMetadataForMarketplace,
} from "../marketplaces/profiles";
import {
  computeVisualFeatureEmbedding,
  findInternalDuplicates,
  persistSimilarityMatches,
  saveAssetEmbedding,
} from "../similarity";
import { TECHNICAL_RULE_VERSION, runDeterministicTechnicalChecks } from "../technical-checks";
import { deleteAssetFiles } from "../storage";
import type {
  AnalysisFinding,
  AnalysisReport,
  AssetRecord,
  JobRecord,
  MarketplaceAssessment,
  MetadataSet,
  SimilarityMatch,
} from "../types";

function mapAssetRow(row: Record<string, unknown>): AssetRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    originalFilename: String(row.original_filename),
    sanitizedFilename: String(row.sanitized_filename),
    extension: String(row.extension),
    detectedMime: String(row.detected_mime),
    assetKind: row.asset_kind as AssetRecord["assetKind"],
    fileSizeBytes: Number(row.file_size_bytes),
    width: row.width === null ? null : Number(row.width),
    height: row.height === null ? null : Number(row.height),
    megapixels: row.megapixels === null ? null : Number(row.megapixels),
    aspectRatio: row.aspect_ratio === null ? null : String(row.aspect_ratio),
    colorSpace: row.color_space === null ? null : String(row.color_space),
    hasAlpha: row.has_alpha === null ? null : Boolean(row.has_alpha),
    sha256: String(row.sha256),
    dhash: row.dhash === null ? null : String(row.dhash),
    originalPath: String(row.original_path),
    previewPath: row.preview_path === null ? null : String(row.preview_path),
    thumbnailPath: row.thumbnail_path === null ? null : String(row.thumbnail_path),
    status: row.status as AssetRecord["status"],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listAssets(filters?: {
  q?: string;
  kind?: string;
  status?: string;
  limit?: number;
  offset?: number;
}): { items: AssetRecord[]; total: number } {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (filters?.q && filters.q.trim()) {
    where.push(`(original_filename LIKE ? OR detected_mime LIKE ?)`);
    const like = `%${filters.q.trim()}%`;
    params.push(like, like);
  }
  if (filters?.kind && filters.kind !== "all") {
    where.push(`asset_kind = ?`);
    params.push(filters.kind);
  }
  if (filters?.status && filters.status !== "all") {
    where.push(`status = ?`);
    params.push(filters.status);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM assets ${whereSql}`)
    .get(...params) as { cnt: number };

  const limit = Math.min(Math.max(filters?.limit ?? 50, 1), 200);
  const offset = Math.max(filters?.offset ?? 0, 0);

  const rows = db
    .prepare(
      `SELECT * FROM assets ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as Record<string, unknown>[];

  return {
    items: rows.map(mapAssetRow),
    total: Number(totalRow.cnt),
  };
}

export function getAssetById(id: string): AssetRecord | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapAssetRow(row) : null;
}

export function getLatestReportForAsset(assetId: string): AnalysisReport | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM analysis_reports WHERE asset_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(assetId) as Record<string, unknown> | undefined;

  if (!row) return null;

  const findingRows = db
    .prepare(`SELECT * FROM analysis_findings WHERE report_id = ?`)
    .all(String(row.id)) as Record<string, unknown>[];

  const findings: AnalysisFinding[] = findingRows.map((f) => ({
    id: String(f.id),
    reportId: String(f.report_id),
    category: f.category as AnalysisFinding["category"],
    severity: f.severity as AnalysisFinding["severity"],
    title: String(f.title),
    explanation: String(f.explanation),
    evidence: f.evidence === null ? null : String(f.evidence),
    detectionMethod: String(f.detection_method),
    dataClass: f.data_class as AnalysisFinding["dataClass"],
    confidence: f.confidence === null ? null : Number(f.confidence),
    recommendation: f.recommendation === null ? null : String(f.recommendation),
    autoFixable: Boolean(f.auto_fixable),
    ruleOrModelVersion: String(f.rule_or_model_version),
  }));

  return {
    id: String(row.id),
    assetId: String(row.asset_id),
    provider: String(row.provider),
    modelId: row.model_id === null ? null : String(row.model_id),
    ruleVersion: String(row.rule_version),
    technicalScore: row.technical_score === null ? null : Number(row.technical_score),
    metadataScore: row.metadata_score === null ? null : Number(row.metadata_score),
    policyReadinessScore:
      row.policy_readiness_score === null ? null : Number(row.policy_readiness_score),
    overallReadinessScore:
      row.overall_readiness_score === null ? null : Number(row.overall_readiness_score),
    riskLabel: row.risk_label as AnalysisReport["riskLabel"],
    aiSummary: row.ai_summary === null ? null : String(row.ai_summary),
    subjectTags: JSON.parse(String(row.subject_tags_json || "[]")),
    styleTags: JSON.parse(String(row.style_tags_json || "[]")),
    colorPalette: JSON.parse(String(row.color_palette_json || "[]")),
    visibleTextDetected:
      row.visible_text_detected === null ? null : String(row.visible_text_detected),
    uncertainAttributes: JSON.parse(String(row.uncertain_attributes_json || "[]")),
    findings,
    createdAt: String(row.created_at),
  };
}

export function getMetadataSetsForAsset(assetId: string): MetadataSet[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM metadata_sets WHERE asset_id = ? ORDER BY updated_at DESC`)
    .all(assetId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    assetId: String(r.asset_id),
    marketplace: String(r.marketplace),
    language: String(r.language),
    title: String(r.title),
    description: String(r.description),
    keywords: JSON.parse(String(r.keywords_json || "[]")),
    category: r.category === null ? null : String(r.category),
    isAiGeneratedDisclosed: Boolean(r.is_ai_generated_disclosed),
    validationStatus: r.validation_status as MetadataSet["validationStatus"],
    validationIssues: JSON.parse(String(r.validation_issues_json || "[]")),
    dataClass: r.data_class as MetadataSet["dataClass"],
    modelId: r.model_id === null ? null : String(r.model_id),
    revisionNumber: Number(r.revision_number),
    updatedAt: String(r.updated_at),
  }));
}

export function getAssessmentsForAsset(assetId: string): MarketplaceAssessment[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM marketplace_assessments WHERE asset_id = ? ORDER BY marketplace_name ASC`)
    .all(assetId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    assetId: String(r.asset_id),
    marketplaceId: String(r.marketplace_id),
    marketplaceName: String(r.marketplace_name),
    ruleVersion: String(r.rule_version),
    sourceUrl: String(r.source_url),
    lastVerifiedDate: String(r.last_verified_date),
    readinessScore: r.readiness_score === null ? null : Number(r.readiness_score),
    status: r.status as MarketplaceAssessment["status"],
    passedCount: Number(r.passed_count),
    failedCount: Number(r.failed_count),
    warningCount: Number(r.warning_count),
    unknownCount: Number(r.unknown_count),
    results: JSON.parse(String(r.results_json || "[]")),
    evaluatedAt: String(r.evaluated_at),
  }));
}

export function getSimilarityMatchesForAsset(assetId: string): SimilarityMatch[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM similarity_matches WHERE asset_id = ? ORDER BY similarity_score DESC`)
    .all(assetId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    assetId: String(r.asset_id),
    candidateAssetId: r.candidate_asset_id === null ? null : String(r.candidate_asset_id),
    candidateFilename: r.candidate_filename === null ? null : String(r.candidate_filename),
    sourceProvider: String(r.source_provider),
    candidateUrl: r.candidate_url === null ? null : String(r.candidate_url),
    matchType: r.match_type as SimilarityMatch["matchType"],
    similarityScore: Number(r.similarity_score),
    hammingDistance: r.hamming_distance === null ? null : Number(r.hamming_distance),
    dataClass: r.data_class as SimilarityMatch["dataClass"],
    coverageNote: String(r.coverage_note),
    observedAt: String(r.observed_at),
    dismissed: Boolean(r.dismissed),
  }));
}

export function createJobRecord(params: {
  assetId: string | null;
  batchId?: string | null;
  jobType: JobRecord["jobType"];
  stage: string;
  message: string;
  provider?: string | null;
  modelId?: string | null;
}): JobRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const job: JobRecord = {
    id: crypto.randomUUID(),
    assetId: params.assetId,
    batchId: params.batchId ?? null,
    jobType: params.jobType,
    status: "queued",
    stage: params.stage,
    percent: null,
    message: params.message,
    provider: params.provider ?? null,
    modelId: params.modelId ?? null,
    retryCount: 0,
    errorSafe: null,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO jobs (id, asset_id, batch_id, job_type, status, stage, percent, message, provider, model_id, retry_count, error_safe, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    job.id,
    job.assetId,
    job.batchId,
    job.jobType,
    job.status,
    job.stage,
    job.percent,
    job.message,
    job.provider,
    job.modelId,
    job.retryCount,
    job.errorSafe,
    job.createdAt,
    job.updatedAt
  );

  return job;
}

export function updateJobRecord(
  jobId: string,
  patch: Partial<Pick<JobRecord, "status" | "stage" | "percent" | "message" | "modelId" | "errorSafe" | "retryCount">>
): void {
  const db = getDb();
  const sets: string[] = ["updated_at = ?"];
  const vals: (string | number | null)[] = [new Date().toISOString()];

  if (patch.status !== undefined) {
    sets.push("status = ?");
    vals.push(patch.status);
  }
  if (patch.stage !== undefined) {
    sets.push("stage = ?");
    vals.push(patch.stage);
  }
  if (patch.percent !== undefined) {
    sets.push("percent = ?");
    vals.push(patch.percent);
  }
  if (patch.message !== undefined) {
    sets.push("message = ?");
    vals.push(patch.message);
  }
  if (patch.modelId !== undefined) {
    sets.push("model_id = ?");
    vals.push(patch.modelId);
  }
  if (patch.errorSafe !== undefined) {
    sets.push("error_safe = ?");
    vals.push(patch.errorSafe);
  }
  if (patch.retryCount !== undefined) {
    sets.push("retry_count = ?");
    vals.push(patch.retryCount);
  }

  vals.push(jobId);
  db.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
}

export async function runFullAssetAnalysis(assetId: string): Promise<{
  report: AnalysisReport;
  assessments: MarketplaceAssessment[];
  duplicates: SimilarityMatch[];
  jobId: string;
}> {
  const db = getDb();
  const asset = getAssetById(assetId);
  if (!asset) {
    throw new Error("Asset not found.");
  }

  const job = createJobRecord({
    assetId,
    jobType: "analyze",
    stage: "validating",
    message: "Starting deterministic technical checks and AI visual inspection",
    provider: "groq+deterministic",
  });

  db.prepare(`UPDATE assets SET status = 'analyzing', updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    assetId
  );

  try {
    updateJobRecord(job.id, {
      status: "processing",
      stage: "technical_checks",
      message: "Running deterministic file & resolution checks",
    });
    const tech = await runDeterministicTechnicalChecks(asset);

    updateJobRecord(job.id, {
      stage: "ai_vision",
      message: "Running AI visual inspection (if configured)",
    });
    const ai = await analyzeAssetWithGroq(asset);

    const allFindings = [...tech.findings];
    if (ai.data) {
      for (const sig of ai.data.potentialComplianceSignals) {
        allFindings.push({
          category: "compliance",
          severity: sig.severity,
          title: sig.title,
          explanation: sig.explanation,
          evidence: "AI visual observation (human review required)",
          detectionMethod: "groq_vision_inspection",
          dataClass: "Estimated",
          confidence: sig.confidence,
          recommendation: "Review visually at 100% zoom and confirm release/IP requirements.",
          autoFixable: false,
          ruleOrModelVersion: ai.modelId || "groq-vision",
        });
      }
      if (ai.data.visibleText) {
        allFindings.push({
          category: "compliance",
          severity: "warning",
          title: "Visible text detected in asset",
          explanation: `Observed text: "${ai.data.visibleText}". Marketplaces often reject unrequested text, watermarks, or trademarked words.`,
          evidence: ai.data.visibleText,
          detectionMethod: "groq_vision_ocr",
          dataClass: "Estimated",
          confidence: 0.78,
          recommendation: "Verify text is intentional, generic, and free of trademarks.",
          autoFixable: false,
          ruleOrModelVersion: ai.modelId || "groq-vision",
        });
      }
    } else if (ai.errorSafe) {
      allFindings.push({
        category: "visual",
        severity: "info",
        title: "AI visual inspection unavailable",
        explanation: ai.errorSafe,
        evidence: null,
        detectionMethod: "groq_vision_inspection",
        dataClass: "Unknown",
        confidence: null,
        recommendation: "Configure GROQ_API_KEY in .env.local to enable AI visual findings.",
        autoFixable: false,
        ruleOrModelVersion: ai.modelId || "unconfigured",
      });
    }

    // Calculate transparent scores
    const hasCritical = allFindings.some((f) => f.severity === "critical");
    const warningCount = allFindings.filter((f) => f.severity === "warning").length;
    const complianceWarnings = allFindings.filter(
      (f) => f.category === "compliance" && (f.severity === "warning" || f.severity === "critical")
    ).length;

    const policyScore =
      ai.available && ai.data
        ? Math.max(0, 100 - complianceWarnings * 20)
        : null;

    const metaSets = getMetadataSetsForAsset(assetId);
    const metaScore =
      metaSets.length > 0
        ? metaSets[0].validationStatus === "valid"
          ? 100
          : metaSets[0].validationStatus === "warnings"
          ? 75
          : 40
        : null;

    const scoreParts = [tech.technicalScore, policyScore, metaScore].filter(
      (s): s is number => s !== null
    );
    const overallScore =
      scoreParts.length > 0
        ? Math.round(scoreParts.reduce((a, b) => a + b, 0) / scoreParts.length)
        : null;

    let riskLabel: AnalysisReport["riskLabel"] = "Low observed risk";
    if (tech.technicalScore === null) {
      riskLabel = "Insufficient data";
    } else if (hasCritical) {
      riskLabel = "High observed risk";
    } else if (warningCount > 0) {
      riskLabel = "Review recommended";
    }

    const reportId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO analysis_reports (
        id, asset_id, provider, model_id, rule_version,
        technical_score, metadata_score, policy_readiness_score, overall_readiness_score,
        risk_label, ai_summary, subject_tags_json, style_tags_json, color_palette_json,
        visible_text_detected, uncertain_attributes_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      reportId,
      assetId,
      ai.available ? "groq" : "deterministic",
      ai.modelId,
      TECHNICAL_RULE_VERSION,
      tech.technicalScore,
      metaScore,
      policyScore,
      overallScore,
      riskLabel,
      ai.data?.summary ?? null,
      JSON.stringify(ai.data?.subjectTags ?? []),
      JSON.stringify(ai.data?.styleTags ?? []),
      JSON.stringify(ai.data?.colorPalette ?? []),
      ai.data?.visibleText ?? null,
      JSON.stringify(ai.data?.uncertainAttributes ?? []),
      now
    );

    const insertFinding = db.prepare(
      `INSERT INTO analysis_findings (
        id, report_id, category, severity, title, explanation, evidence,
        detection_method, data_class, confidence, recommendation, auto_fixable, rule_or_model_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const f of allFindings) {
      insertFinding.run(
        crypto.randomUUID(),
        reportId,
        f.category,
        f.severity,
        f.title,
        f.explanation,
        f.evidence,
        f.detectionMethod,
        f.dataClass,
        f.confidence,
        f.recommendation,
        f.autoFixable ? 1 : 0,
        f.ruleOrModelVersion
      );
    }

    // Evaluate marketplace readiness
    const assessments = evaluateAndSaveAllMarketplaces(asset);

    // Compute local visual feature embedding if raster/preview exists
    const embSource = asset.previewPath || (asset.assetKind === "raster" ? asset.originalPath : null);
    if (embSource && fs.existsSync(embSource)) {
      const emb = await computeVisualFeatureEmbedding(fs.readFileSync(embSource));
      if (emb) saveAssetEmbedding(asset.id, emb);
    }

    // Run internal Duplicate Radar
    const duplicates = findInternalDuplicates(asset);
    persistSimilarityMatches(assetId, duplicates);

    const finalAssetStatus: AssetRecord["status"] = hasCritical
      ? "needs_fix"
      : "analyzed";
    db.prepare(`UPDATE assets SET status = ?, updated_at = ? WHERE id = ?`).run(
      finalAssetStatus,
      new Date().toISOString(),
      assetId
    );

    updateJobRecord(job.id, {
      status: "completed",
      stage: "done",
      percent: 100,
      modelId: ai.modelId,
      message: "Analysis, marketplace readiness, and duplicate radar completed.",
    });

    logAuditEvent("asset_analyzed", "asset", assetId, {
      reportId,
      provider: ai.available ? "groq" : "deterministic",
      riskLabel,
    });

    const report = getLatestReportForAsset(assetId)!;
    return { report, assessments, duplicates, jobId: job.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Analysis failed.";
    updateJobRecord(job.id, {
      status: "failed",
      stage: "error",
      errorSafe: msg,
      message: "Analysis failed.",
    });
    db.prepare(`UPDATE assets SET status = 'failed', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      assetId
    );
    throw err;
  }
}

export function evaluateAndSaveAllMarketplaces(asset: AssetRecord): MarketplaceAssessment[] {
  const db = getDb();
  const metaSets = getMetadataSetsForAsset(asset.id);

  const upsert = db.prepare(
    `INSERT INTO marketplace_assessments (
      id, asset_id, marketplace_id, marketplace_name, rule_version, source_url,
      last_verified_date, readiness_score, status, passed_count, failed_count,
      warning_count, unknown_count, results_json, evaluated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(asset_id, marketplace_id) DO UPDATE SET
      rule_version = excluded.rule_version,
      readiness_score = excluded.readiness_score,
      status = excluded.status,
      passed_count = excluded.passed_count,
      failed_count = excluded.failed_count,
      warning_count = excluded.warning_count,
      unknown_count = excluded.unknown_count,
      results_json = excluded.results_json,
      evaluated_at = excluded.evaluated_at`
  );

  for (const profile of MARKETPLACE_PROFILES) {
    const matchingMeta =
      metaSets.find((m) => m.marketplace === profile.id) || metaSets[0] || null;
    const evalRes = evaluateMarketplaceReadiness(asset, profile, matchingMeta);
    upsert.run(
      crypto.randomUUID(),
      asset.id,
      evalRes.marketplaceId,
      evalRes.marketplaceName,
      evalRes.ruleVersion,
      evalRes.sourceUrl,
      evalRes.lastVerifiedDate,
      evalRes.readinessScore,
      evalRes.status,
      evalRes.passedCount,
      evalRes.failedCount,
      evalRes.warningCount,
      evalRes.unknownCount,
      JSON.stringify(evalRes.results),
      evalRes.evaluatedAt
    );
  }

  return getAssessmentsForAsset(asset.id);
}

export async function generateAndSaveMetadata(params: {
  assetId: string;
  marketplaceId: string;
  language?: string;
  omitDescription?: boolean;
}): Promise<{
  metadata: MetadataSet;
  usedFallback: boolean;
  errorSafe: string | null;
}> {
  const asset = getAssetById(params.assetId);
  if (!asset) throw new Error("Asset not found.");
  const profile = getMarketplaceProfile(params.marketplaceId) || MARKETPLACE_PROFILES[0];
  const language = params.language || "en";
  const latestReport = getLatestReportForAsset(asset.id);
  let effectiveReport = latestReport;
  let linkedSourceVisual: Awaited<ReturnType<typeof analyzeAssetWithGroq>>["data"] = null;

  // For VectorCraft edited versions (.eps/.svg/.jpg) lacking their own report, inherit linked source visual context
  if (!effectiveReport?.aiSummary) {
    const editLink = getDb()
      .prepare(`SELECT source_asset_id FROM vectorcraft_asset_edits WHERE edited_asset_id = ? LIMIT 1`)
      .get(asset.id) as { source_asset_id: string } | undefined;
    if (editLink?.source_asset_id) {
      const sourceReport = getLatestReportForAsset(editLink.source_asset_id);
      if (sourceReport?.aiSummary) {
        effectiveReport = sourceReport;
      } else {
        const sourceAsset = getAssetById(editLink.source_asset_id);
        if (sourceAsset) {
          const sourceVisual = await analyzeAssetWithGroq(sourceAsset);
          if (sourceVisual.data?.summary) {
            linkedSourceVisual = sourceVisual.data;
          }
        }
      }
    }
  }

  const visualAnalysis =
    effectiveReport?.aiSummary || linkedSourceVisual?.summary
      ? null
      : await analyzeAssetWithGroq(asset);
  const subjectTags = effectiveReport?.subjectTags.length
    ? effectiveReport.subjectTags
    : linkedSourceVisual?.subjectTags ?? visualAnalysis?.data?.subjectTags ?? [];
  const styleTags = effectiveReport?.styleTags.length
    ? effectiveReport.styleTags
    : linkedSourceVisual?.styleTags ?? visualAnalysis?.data?.styleTags ?? [];
  const colorPalette = effectiveReport?.colorPalette.length
    ? effectiveReport.colorPalette
    : linkedSourceVisual?.colorPalette ?? visualAnalysis?.data?.colorPalette ?? [];

  const gen = await generateMetadataWithGroq({
    asset,
    marketplaceName: profile.name,
    titleMaxLength: profile.titleMaxLength,
    minKeywords: profile.minKeywords,
    maxKeywords: profile.maxKeywords,
    language,
    aiSummary:
      effectiveReport?.aiSummary ??
      linkedSourceVisual?.summary ??
      visualAnalysis?.data?.summary ??
      null,
    subjectTags,
    styleTags,
    colorPalette,
    visibleText:
      effectiveReport?.visibleTextDetected ??
      linkedSourceVisual?.visibleText ??
      visualAnalysis?.data?.visibleText ??
      null,
    omitDescription: params.omitDescription,
  });

  const metadata = saveMetadataSet({
    assetId: asset.id,
    marketplaceId: profile.id,
    language,
    title: gen.data.title,
    description: params.omitDescription ? "" : gen.data.description,
    keywords: gen.data.keywords,
    category: gen.data.category,
    isAiGeneratedDisclosed: false,
    modelId: gen.modelId,
    source: gen.usedFallback ? "fallback_draft" : "groq_generated",
  });
  return { metadata, usedFallback: gen.usedFallback, errorSafe: gen.errorSafe };
}

export function saveMetadataSet(params: {
  assetId: string;
  marketplaceId: string;
  language: string;
  title: string;
  description: string;
  keywords: string[];
  category: string | null;
  isAiGeneratedDisclosed: boolean;
  modelId: string | null;
  source: string;
}): MetadataSet {
  const db = getDb();
  const profile = getMarketplaceProfile(params.marketplaceId) || MARKETPLACE_PROFILES[0];
  const validation = validateMetadataForMarketplace(
    profile,
    params.title,
    params.description,
    params.keywords
  );

  const existing = db
    .prepare(
      `SELECT id, revision_number FROM metadata_sets WHERE asset_id = ? AND marketplace = ? AND language = ?`
    )
    .get(params.assetId, profile.id, params.language) as
    | { id: string; revision_number: number }
    | undefined;

  const id = existing?.id || crypto.randomUUID();
  const rev = existing ? existing.revision_number + 1 : 1;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO metadata_sets (
      id, asset_id, marketplace, language, title, description, keywords_json,
      category, is_ai_generated_disclosed, validation_status, validation_issues_json,
      data_class, model_id, revision_number, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Estimated', ?, ?, ?)
    ON CONFLICT(asset_id, marketplace, language) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      keywords_json = excluded.keywords_json,
      category = excluded.category,
      is_ai_generated_disclosed = excluded.is_ai_generated_disclosed,
      validation_status = excluded.validation_status,
      validation_issues_json = excluded.validation_issues_json,
      model_id = excluded.model_id,
      revision_number = excluded.revision_number,
      updated_at = excluded.updated_at`
  ).run(
    id,
    params.assetId,
    profile.id,
    params.language,
    params.title.trim(),
    params.description.trim(),
    JSON.stringify(params.keywords),
    params.category,
    params.isAiGeneratedDisclosed ? 1 : 0,
    validation.status,
    JSON.stringify(validation.issues),
    params.modelId,
    rev,
    now
  );

  db.prepare(
    `INSERT INTO metadata_revisions (
      id, metadata_set_id, revision_number, title, description, keywords_json, category, source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    id,
    rev,
    params.title.trim(),
    params.description.trim(),
    JSON.stringify(params.keywords),
    params.category,
    params.source,
    now
  );

  const asset = getAssetById(params.assetId);
  if (asset) {
    evaluateAndSaveAllMarketplaces(asset);
  }

  return getMetadataSetsForAsset(params.assetId).find((m) => m.id === id)!;
}

export function deleteAssetById(assetId: string): boolean {
  const db = getDb();
  const asset = getAssetById(assetId);
  if (!asset) return false;

  const projectFiles = db
    .prepare(
      `SELECT r.storage_path
       FROM vectorcraft_project_revisions r
       JOIN vectorcraft_projects p ON p.id = r.project_id
       WHERE p.asset_id = ?`
    )
    .all(assetId) as Array<{ storage_path: string }>;
  db.prepare(`DELETE FROM assets WHERE id = ?`).run(assetId);
  deleteAssetFiles(asset.originalPath, asset.previewPath, asset.thumbnailPath);
  for (const row of projectFiles) {
    if (fs.existsSync(row.storage_path)) {
      try {
        fs.unlinkSync(row.storage_path);
      } catch {
        // Keep deletion of the asset independent from best-effort project-file cleanup.
      }
    }
  }
  logAuditEvent("asset_deleted", "asset", assetId, { filename: asset.originalFilename });
  return true;
}
