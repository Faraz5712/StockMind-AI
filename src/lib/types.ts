export type DataClass = "Verified" | "Observed" | "Estimated" | "Unknown";
export type FindingSeverity = "critical" | "warning" | "info" | "pass";
export type JobStatus =
  | "queued"
  | "validating"
  | "processing"
  | "partial"
  | "completed"
  | "failed"
  | "cancel_requested"
  | "cancelled";

export type AssetKind = "raster" | "vector" | "document" | "unsupported";

export interface AssetRecord {
  id: string;
  userId: string;
  originalFilename: string;
  sanitizedFilename: string;
  extension: string;
  detectedMime: string;
  assetKind: AssetKind;
  fileSizeBytes: number;
  width: number | null;
  height: number | null;
  megapixels: number | null;
  aspectRatio: string | null;
  colorSpace: string | null;
  hasAlpha: boolean | null;
  sha256: string;
  dhash: string | null;
  originalPath: string;
  previewPath: string | null;
  thumbnailPath: string | null;
  status: "uploaded" | "analyzing" | "analyzed" | "needs_fix" | "failed";
  createdAt: string;
  updatedAt: string;
}

export interface AnalysisFinding {
  id: string;
  reportId: string;
  category: "technical" | "visual" | "compliance" | "vector";
  severity: FindingSeverity;
  title: string;
  explanation: string;
  evidence: string | null;
  detectionMethod: string;
  dataClass: DataClass;
  confidence: number | null; // 0..1
  recommendation: string | null;
  autoFixable: boolean;
  ruleOrModelVersion: string;
}

export interface AnalysisReport {
  id: string;
  assetId: string;
  provider: string;
  modelId: string | null;
  ruleVersion: string;
  technicalScore: number | null;
  metadataScore: number | null;
  policyReadinessScore: number | null;
  overallReadinessScore: number | null;
  riskLabel: "Low observed risk" | "Review recommended" | "High observed risk" | "Insufficient data";
  aiSummary: string | null;
  subjectTags: string[];
  styleTags: string[];
  colorPalette: string[];
  visibleTextDetected: string | null;
  uncertainAttributes: string[];
  findings: AnalysisFinding[];
  createdAt: string;
}

export interface MetadataSet {
  id: string;
  assetId: string;
  marketplace: string;
  language: string;
  title: string;
  description: string;
  keywords: string[];
  category: string | null;
  isAiGeneratedDisclosed: boolean;
  validationStatus: "valid" | "warnings" | "invalid";
  validationIssues: string[];
  dataClass: DataClass;
  modelId: string | null;
  revisionNumber: number;
  updatedAt: string;
}

export interface MarketplaceRuleResult {
  ruleId: string;
  name: string;
  status: "passed" | "failed" | "warning" | "unknown";
  dataClass: DataClass;
  evidence: string;
  recommendation: string | null;
}

export interface MarketplaceAssessment {
  id: string;
  assetId: string;
  marketplaceId: string;
  marketplaceName: string;
  ruleVersion: string;
  sourceUrl: string;
  lastVerifiedDate: string;
  readinessScore: number | null;
  status: "Ready for user review" | "Needs fixes" | "High risk" | "Insufficient data";
  passedCount: number;
  failedCount: number;
  warningCount: number;
  unknownCount: number;
  results: MarketplaceRuleResult[];
  evaluatedAt: string;
}

export interface SimilarityMatch {
  id: string;
  assetId: string;
  candidateAssetId: string | null;
  candidateFilename: string | null;
  sourceProvider: string;
  candidateUrl: string | null;
  matchType: "exact" | "near_duplicate" | "visual_similarity";
  similarityScore: number; // 0..100
  hammingDistance: number | null;
  dataClass: DataClass;
  coverageNote: string;
  observedAt: string;
  dismissed: boolean;
}

export interface JobRecord {
  id: string;
  assetId: string | null;
  batchId: string | null;
  jobType: "upload" | "analyze" | "metadata" | "readiness" | "similarity" | "export";
  status: JobStatus;
  stage: string;
  percent: number | null;
  message: string;
  provider: string | null;
  modelId: string | null;
  retryCount: number;
  errorSafe: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlannerItem {
  id: string;
  title: string;
  columnStatus:
    | "Idea"
    | "To Create"
    | "Created"
    | "To Inspect"
    | "Fix Needed"
    | "Metadata Ready"
    | "Ready to Submit"
    | "Submitted"
    | "Accepted"
    | "Rejected";
  assetId: string | null;
  marketplaces: string[];
  dueDate: string | null;
  tags: string[];
  notes: string;
  statusSource: "manual" | "import" | "system";
  createdAt: string;
  updatedAt: string;
}

export interface RejectionRecord {
  id: string;
  assetId: string | null;
  marketplace: string;
  rawReason: string;
  normalizedCategory: string;
  notes: string;
  rejectedAt: string;
  createdAt: string;
}

export interface EarningsRecord {
  id: string;
  marketplace: string;
  amount: number;
  currency: string;
  downloads: number;
  periodDate: string;
  source: "manual" | "csv_import";
  notes: string;
  createdAt: string;
}
