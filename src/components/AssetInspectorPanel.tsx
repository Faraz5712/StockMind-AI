"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  CopyCheck,
  ExternalLink,
  Info,
  Loader2,
  Maximize2,
  RefreshCw,
  Save,
  ScanLine,
  Sparkles,
  Trash2,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { DataClassBadge } from "./DataClassBadge";
import { AnimatedTabs, RadialGauge, SpotlightCard } from "./motion/MotionPrimitives";
import { MARKETPLACE_PROFILES } from "@/lib/marketplaces/profiles";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  { ssr: false }
);
import type {
  AnalysisReport,
  AssetRecord,
  MarketplaceAssessment,
  MetadataSet,
  SimilarityMatch,
} from "@/lib/types";

interface AssetBundle {
  asset: AssetRecord;
  report: AnalysisReport | null;
  metadataSets: MetadataSet[];
  assessments: MarketplaceAssessment[];
  duplicates: SimilarityMatch[];
}

export function AssetInspectorPanel({
  assetId,
  initialTab = "inspector",
  onDeleted,
  onUpdated,
}: {
  assetId: string;
  initialTab?: "inspector" | "metadata" | "readiness" | "duplicates";
  onDeleted: () => void;
  onUpdated: () => void;
}) {
  const [bundle, setBundle] = useState<AssetBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(initialTab);
  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [scanOverlay, setScanOverlay] = useState(false);
  const [wipePct, setWipePct] = useState(50);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [externalProviders, setExternalProviders] = useState<
    Array<{ provider: string; status: string; coverageNote: string }>
  >([]);
  const [compareCandidate, setCompareCandidate] = useState<SimilarityMatch | null>(null);

  // Metadata editor state
  const [selectedMarketplace, setSelectedMarketplace] = useState("adobe_stock");
  const [selectedLanguage, setSelectedLanguage] = useState("en");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [keywordsText, setKeywordsText] = useState("");
  const [category, setCategory] = useState("");
  const [aiDisclosed, setAiDisclosed] = useState(false);
  const [revisions, setRevisions] = useState<
    Array<{
      id: string;
      marketplace: string;
      revisionNumber: number;
      title: string;
      description: string;
      keywords: string[];
      category: string | null;
      source: string;
      createdAt: string;
    }>
  >([]);
  const [showCompare, setShowCompare] = useState(false);

  async function loadBundle() {
    setLoading(true);
    try {
      const [res, metaRes] = await Promise.all([
        fetch(`/api/assets/${assetId}`),
        fetch(`/api/assets/${assetId}/metadata`),
      ]);
      if (res.ok) {
        const data = (await res.json()) as AssetBundle;
        setBundle(data);
        syncMetadataForm(data.metadataSets, selectedMarketplace);
      }
      if (metaRes.ok) {
        const metaData = (await metaRes.json()) as { revisions?: typeof revisions };
        setRevisions(metaData.revisions || []);
      }
    } finally {
      setLoading(false);
    }
  }

  function syncMetadataForm(sets: MetadataSet[], mpId: string, lang = selectedLanguage) {
    const match =
      sets.find((m) => m.marketplace === mpId && m.language === lang) ||
      sets.find((m) => m.marketplace === mpId) ||
      sets[0];
    if (match) {
      setTitle(match.title);
      setDescription(match.description);
      setKeywordsText(match.keywords.join(", "));
      setCategory(match.category || "");
      setAiDisclosed(match.isAiGeneratedDisclosed);
    } else {
      setTitle("");
      setDescription("");
      setKeywordsText("");
      setCategory("");
      setAiDisclosed(false);
    }
  }

  useEffect(() => {
    loadBundle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId]);

  useEffect(() => {
    if (bundle) {
      syncMetadataForm(bundle.metadataSets, selectedMarketplace, selectedLanguage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMarketplace, selectedLanguage]);

  async function handleReanalyze() {
    setBusyAction("analyze");
    setToast(null);
    try {
      const res = await fetch(`/api/assets/${assetId}/analyze`, { method: "POST" });
      if (!res.ok) throw new Error("Analysis failed");
      await loadBundle();
      onUpdated();
      setToast("Inspection & readiness refreshed.");
    } catch {
      setToast("Analysis encountered an error.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateMetadata() {
    setBusyAction("generate_meta");
    setToast(null);
    try {
      const res = await fetch(`/api/assets/${assetId}/metadata`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate",
          marketplaceId: selectedMarketplace,
          language: selectedLanguage,
        }),
      });
      const data = (await res.json()) as {
        metadata?: MetadataSet;
        generation?: { usedFallback: boolean; error: string | null };
        error?: string;
      };
      if (!res.ok || !data.metadata) {
        throw new Error(data.error || `Metadata generation failed (HTTP ${res.status}).`);
      }
      const { metadata } = data;
      setTitle(metadata.title);
      setDescription(metadata.description);
      setKeywordsText(metadata.keywords.join(", "));
      setCategory(metadata.category || "");
      await loadBundle();
      onUpdated();
      if (data.generation?.usedFallback) {
        setToast(
          data.generation.error
            ? `Local draft created; Groq AI failed: ${data.generation.error}`
            : "Local draft created; configure a valid Groq API key for AI metadata."
        );
      } else {
        setToast(`Generated metadata draft for ${selectedMarketplace}.`);
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Metadata generation failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveMetadata() {
    setBusyAction("save_meta");
    setToast(null);
    try {
      const keywords = keywordsText
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      const res = await fetch(`/api/assets/${assetId}/metadata`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          marketplaceId: selectedMarketplace,
          language: selectedLanguage,
          title,
          description,
          keywords,
          category: category || null,
          isAiGeneratedDisclosed: aiDisclosed,
        }),
      });
      if (!res.ok) throw new Error("Save failed");
      await loadBundle();
      onUpdated();
      setToast("Metadata revision saved & validated.");
    } catch {
      setToast("Failed to save metadata.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDelete() {
    if (!confirm("Delete this asset and its stored files permanently?")) return;
    setBusyAction("delete");
    const res = await fetch(`/api/assets/${assetId}`, { method: "DELETE" });
    if (res.ok) {
      onDeleted();
    } else {
      setBusyAction(null);
      setToast("Could not delete asset.");
    }
  }

  async function handleExternalSearch() {
    setBusyAction("external_dup");
    setToast(null);
    try {
      const res = await fetch(`/api/assets/${assetId}/external-duplicates`, {
        method: "POST",
      });
      if (res.ok) {
        const data = (await res.json()) as {
          providers?: Array<{ provider: string; status: string; coverageNote: string }>;
          queryUsed?: string;
        };
        if (data.providers) setExternalProviders(data.providers);
        await loadBundle();
        setToast(`External public search completed (query: "${data.queryUsed || ""}").`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-[var(--sm-muted)]">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        Loading asset intelligence...
      </div>
    );
  }

  if (!bundle) {
    return <div className="p-6 text-sm text-[var(--sm-danger)]">Asset not found.</div>;
  }

  const { asset, report, assessments, duplicates, metadataSets } = bundle;
  const activeMeta = metadataSets.find((m) => m.marketplace === selectedMarketplace);
  const activeMarketplace = MARKETPLACE_PROFILES.find(
    (profile) => profile.id === selectedMarketplace
  );
  const keywordLimit = activeMarketplace?.maxKeywords ?? 49;
  const keywordCount = keywordsText
    .split(",")
    .map((keyword) => keyword.trim())
    .filter(Boolean).length;

  return (
    <div className="space-y-5 sm-animate-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--sm-border)]">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{asset.originalFilename}</h2>
          <p className="text-xs text-[var(--sm-muted)] mt-0.5">
            {asset.detectedMime} · {asset.width ? `${asset.width}×${asset.height}` : "Vector/Doc"}
            {asset.megapixels ? ` (${asset.megapixels} MP)` : ""} ·{" "}
            {(asset.fileSizeBytes / 1024).toFixed(1)} KB · SHA-256 {asset.sha256.slice(0, 12)}…
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              await fetch("/api/planner", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: asset.originalFilename,
                  assetId: asset.id,
                  columnStatus: asset.status === "needs_fix" ? "Fix Needed" : "Metadata Ready",
                  marketplaces: [selectedMarketplace],
                }),
              });
              setToast("Added asset to Upload Planner.");
              onUpdated();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] transition cursor-pointer"
          >
            Send to Planner
          </button>
          <button
            onClick={handleReanalyze}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === "analyze" ? "animate-spin" : ""}`} />
            Re-run Inspection
          </button>
          <button
            onClick={handleDelete}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
        </div>
      </div>

      {toast && (
        <div className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-cyan)]/40 text-[var(--sm-cyan)]">
          {toast}
        </div>
      )}

      {/* Preview + Score Summary Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Futuristic AI Scanner Preview Canvas */}
        <SpotlightCard className="lg:col-span-5 p-3.5 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[var(--sm-muted)]">
              AI Scanner Canvas (Original immutable)
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setScanOverlay((s) => !s)}
                className={`p-1 rounded transition cursor-pointer ${
                  scanOverlay ? "bg-cyan-500/20 text-cyan-300" : "hover:bg-[var(--sm-elevated)]"
                }`}
                title="Toggle AI scanner overlay"
              >
                <ScanLine className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                className="p-1 rounded hover:bg-[var(--sm-elevated)] cursor-pointer"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] text-[var(--sm-muted)] w-10 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                className="p-1 rounded hover:bg-[var(--sm-elevated)] cursor-pointer"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setFullscreen((f) => !f)}
                className="p-1 rounded hover:bg-[var(--sm-elevated)] cursor-pointer"
                title="Toggle fullscreen"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div
            className={`relative overflow-auto rounded-xl bg-black/50 border border-[var(--sm-border)] flex items-center justify-center ${
              fullscreen ? "fixed inset-6 z-50 bg-black/95 p-6" : "h-64"
            }`}
          >
            {/* HUD Corner Brackets */}
            <span className="pointer-events-none absolute top-2 left-2 w-3 h-3 border-t-2 border-l-2 border-cyan-400/60" />
            <span className="pointer-events-none absolute top-2 right-2 w-3 h-3 border-t-2 border-r-2 border-cyan-400/60" />
            <span className="pointer-events-none absolute bottom-2 left-2 w-3 h-3 border-b-2 border-l-2 border-violet-400/60" />
            <span className="pointer-events-none absolute bottom-2 right-2 w-3 h-3 border-b-2 border-r-2 border-violet-400/60" />
            {(busyAction === "analyze" || scanOverlay) && <div className="sm-scan-beam z-20" />}

            {fullscreen && (
              <button
                onClick={() => setFullscreen(false)}
                className="absolute top-4 right-4 px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs cursor-pointer z-30"
              >
                Close Fullscreen
              </button>
            )}
            {asset.previewPath || asset.assetKind === "raster" || asset.detectedMime === "image/svg+xml" ? (
              <img
                src={`/api/assets/${asset.id}/file?variant=preview`}
                alt={asset.originalFilename}
                style={{ transform: `scale(${zoom})`, transformOrigin: "center" }}
                className="max-h-full max-w-full object-contain transition-transform"
              />
            ) : (
              <div className="text-center p-4 text-xs text-[var(--sm-muted)]">
                No raster preview available for {asset.extension.toUpperCase()}.
              </div>
            )}
          </div>
        </SpotlightCard>

        {/* Scores & AI Summary */}
        <div className="lg:col-span-7 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <ScoreCard
              label="Technical"
              value={report?.technicalScore ?? null}
              dataClass="Verified"
              color="#34d399"
            />
            <ScoreCard
              label="Policy Risk"
              value={report?.policyReadinessScore ?? null}
              dataClass={report?.policyReadinessScore !== null ? "Estimated" : "Unknown"}
              color="#8b5cf6"
            />
            <ScoreCard
              label="Metadata"
              value={report?.metadataScore ?? null}
              dataClass={report?.metadataScore !== null ? "Verified" : "Unknown"}
              color="#3b82f6"
            />
            <ScoreCard
              label="Overall"
              value={report?.overallReadinessScore ?? null}
              dataClass="Estimated"
              subtitle={report?.riskLabel || "Insufficient data"}
              color="#22d3ee"
            />
          </div>

          <SpotlightCard className="p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--sm-muted)]">
                    AI Visual Intelligence Summary
                  </span>
                  <DataClassBadge dataClass={report?.aiSummary ? "Estimated" : "Unknown"} />
                </div>
                <p className="text-sm leading-relaxed">
                  {report?.aiSummary ||
                    "No AI visual summary yet. Configure your Groq key in API & Integrations and click Re-run Inspection."}
                </p>
              </div>
              <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
                <GlbModelStage
                  modelUrl="/models/modules/scanner-rig.glb"
                  className="w-full h-16"
                  cameraZ={3.3}
                  fallbackLabel="3D Rig"
                />
              </div>
            </div>
            {report && report.subjectTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {report.subjectTags.slice(0, 12).map((t) => (
                  <motion.span
                    key={t}
                    whileHover={{ scale: 1.05 }}
                    className="px-2.5 py-0.5 text-[11px] rounded-full bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
                  >
                    {t}
                  </motion.span>
                ))}
              </div>
            )}
          </SpotlightCard>
        </div>
      </div>

      {/* Animated Sub-tabs */}
      <AnimatedTabs
        layoutId="inspector-subtabs"
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "inspector", label: `Findings (${report?.findings.length ?? 0})` },
          { id: "metadata", label: "Metadata Studio" },
          { id: "readiness", label: `Marketplace Readiness (${assessments.length})` },
          { id: "duplicates", label: `Duplicate Radar (${duplicates.length})` },
        ]}
      />

      {/* Tab Content */}
      {tab === "inspector" && (
        <div className="space-y-2.5">
          {report && report.findings.some((f) => f.severity === "critical" || f.severity === "warning") && (
            <div className="rounded-xl border border-violet-400/35 bg-violet-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-violet-100">
                Issues detected. Use your Groq key to auto-fix compliance &amp; SEO metadata issues.
              </span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={async () => {
                  setBusyAction("autofix");
                  setToast(null);
                  try {
                    const res = await fetch(`/api/assets/${asset.id}/autofix`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ marketplaceId: selectedMarketplace }),
                    });
                    const data = (await res.json()) as { resolutionSummary?: string; error?: string };
                    if (!res.ok) throw new Error(data.error || "Auto-fix failed.");
                    setToast(`Groq Auto-Fix: ${data.resolutionSummary || "Applied."}`);
                    await loadBundle();
                    onUpdated();
                  } catch (err) {
                    setToast(err instanceof Error ? err.message : "Groq Auto-Fix failed.");
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                {busyAction === "autofix" ? "Auto-Fixing…" : "Auto-Fix with Groq"}
              </button>
            </div>
          )}
          {!report || report.findings.length === 0 ? (
            <p className="text-sm text-[var(--sm-muted)] py-4">No findings recorded yet.</p>
          ) : (
            report.findings.map((f) => (
              <div
                key={f.id}
                className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-3.5 flex items-start gap-3"
              >
                <div className="mt-0.5">
                  {f.severity === "critical" && <XCircle className="w-4 h-4 text-red-400" />}
                  {f.severity === "warning" && <AlertTriangle className="w-4 h-4 text-amber-400" />}
                  {f.severity === "pass" && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                  {f.severity === "info" && <Info className="w-4 h-4 text-cyan-400" />}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{f.title}</span>
                    <DataClassBadge dataClass={f.dataClass} />
                    <span className="text-[11px] text-[var(--sm-muted)]">
                      {f.detectionMethod} · {f.ruleOrModelVersion}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--sm-muted)]">{f.explanation}</p>
                  {f.evidence && (
                    <p className="text-[11px] font-mono text-[var(--sm-cyan)]/90">
                      Evidence: {f.evidence}
                    </p>
                  )}
                  {f.recommendation && (
                    <p className="text-xs text-amber-300/90">Action: {f.recommendation}</p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "metadata" && (
        <div className="space-y-4">
          <div className="sm-holo-panel rounded-xl p-3 flex items-center gap-3">
            <div className="w-16 h-14 rounded-lg bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
              <GlbModelStage
                modelUrl="/models/modules/metadata-studio.glb"
                className="w-full h-14"
                cameraZ={3.3}
                fallbackLabel="3D Meta"
              />
            </div>
            <div className="text-xs">
              <div className="font-semibold">Metadata Synthesis Core</div>
              <div className="text-[var(--sm-muted)]">
                Generate, validate, compare, and version marketplace-specific titles and keywords across 6 languages.
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-[var(--sm-muted)]">Target Marketplace:</label>
              <select
                value={selectedMarketplace}
                onChange={(e) => setSelectedMarketplace(e.target.value)}
                className="px-3 py-1.5 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
              >
                <option value="adobe_stock">Adobe Stock</option>
                <option value="shutterstock">Shutterstock</option>
                <option value="freepik">Freepik</option>
                <option value="vecteezy">Vecteezy</option>
                <option value="istock">iStock / Getty</option>
                <option value="dreamstime">Dreamstime</option>
              </select>
              <select
                value={selectedLanguage}
                onChange={(e) => setSelectedLanguage(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
                title="Metadata language"
              >
                <option value="en">EN</option>
                <option value="es">ES</option>
                <option value="fr">FR</option>
                <option value="de">DE</option>
                <option value="pt">PT</option>
                <option value="ja">JA</option>
              </select>
              {activeMeta && (
                <span className="text-[11px] text-[var(--sm-muted)]">
                  Rev #{activeMeta.revisionNumber} · {activeMeta.validationStatus}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleGenerateMetadata}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-violet)] text-white hover:opacity-90 transition cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {busyAction === "generate_meta" ? "Generating..." : "AI Generate Metadata"}
              </button>
              <button
                onClick={handleSaveMetadata}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 hover:opacity-90 transition cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                Save Revision
              </button>
            </div>
          </div>

          {activeMeta && activeMeta.validationIssues.length > 0 && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-300 space-y-1">
              {activeMeta.validationIssues.map((iss, i) => (
                <div key={i}>• {iss}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="commercial-title" className="text-xs font-medium text-[var(--sm-muted)]">
                  Commercial Title · AI Title
                </label>
                <span className="text-[11px] text-[var(--sm-muted)]">
                  {title.length} chars · Recommended: 40–70
                </span>
              </div>
              <input
                id="commercial-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Concise, descriptive stock title..."
                className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--sm-muted)]">Category</label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. Technology, Business, Nature"
                className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--sm-muted)]">
              Description ({description.length} chars)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Factual description grounded in what is visible..."
              className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="microstock-tags" className="text-xs font-medium text-[var(--sm-muted)]">
                Microstock Tag Studio
              </label>
              <span className={`text-[11px] ${keywordCount > keywordLimit ? "text-red-400" : "text-[var(--sm-muted)]"}`}>
                {keywordCount}/{keywordLimit}
              </span>
            </div>
            <textarea
              id="microstock-tags"
              rows={3}
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
              placeholder="keyword1, keyword2, keyword3..."
              className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={aiDisclosed}
              onChange={(e) => setAiDisclosed(e.target.checked)}
              className="rounded"
            />
            Disclose as Generative AI content on export (required by Adobe Stock, Shutterstock, Freepik, etc.)
          </label>

          {/* Side-by-Side Variant Comparison & Revision History */}
          <div className="pt-4 border-t border-[var(--sm-border)] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--sm-muted)]">
                Saved Marketplace Variants ({metadataSets.length}) & Revision History ({revisions.length})
              </span>
              {metadataSets.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowCompare((v) => !v)}
                  className="text-xs text-[var(--sm-cyan)] hover:underline cursor-pointer"
                >
                  {showCompare ? "Hide Variant Comparison" : "Compare Marketplace Variants"}
                </button>
              )}
            </div>

            {showCompare && metadataSets.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {metadataSets.map((ms) => (
                  <div
                    key={ms.id}
                    className="rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-3 text-xs space-y-1"
                  >
                    <div className="font-semibold flex justify-between">
                      <span>{ms.marketplace}</span>
                      <span className="text-[var(--sm-muted)]">Rev #{ms.revisionNumber}</span>
                    </div>
                    <div className="font-medium">{ms.title}</div>
                    <div className="text-[11px] text-[var(--sm-muted)]">
                      {ms.keywords.length} keywords · {ms.validationStatus}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {revisions.length > 0 && (
              <div className="max-h-40 overflow-y-auto space-y-1.5">
                {revisions.slice(0, 8).map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-lg bg-[var(--sm-surface)] border border-[var(--sm-border)] p-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold">{rev.marketplace}</span> · Rev #{rev.revisionNumber}{" "}
                      <span className="text-[var(--sm-muted)]">({rev.source})</span>
                      <div className="truncate text-[11px] text-[var(--sm-muted)]">{rev.title}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMarketplace(rev.marketplace);
                        setTitle(rev.title);
                        setDescription(rev.description);
                        setKeywordsText(rev.keywords.join(", "));
                        setCategory(rev.category || "");
                      }}
                      className="px-2 py-1 rounded text-[11px] bg-[var(--sm-elevated)] border border-[var(--sm-border)] cursor-pointer shrink-0"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "readiness" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {assessments.map((a) => (
            <SpotlightCard key={a.id} className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold">{a.marketplaceName}</h4>
                  <p className="text-[11px] text-[var(--sm-muted)]">
                    Rule {a.ruleVersion} · Verified {a.lastVerifiedDate}
                  </p>
                  <div className="text-[11px] font-medium text-[var(--sm-cyan)] mt-1">{a.status}</div>
                </div>
                <RadialGauge
                  value={a.readinessScore}
                  size={60}
                  stroke={5}
                  color={
                    a.failedCount > 0 ? "#fbbf24" : a.readinessScore && a.readinessScore >= 80 ? "#34d399" : "#22d3ee"
                  }
                />
              </div>
              <div className="flex gap-3 text-[11px]">
                <span className="text-emerald-400">{a.passedCount} passed</span>
                <span className="text-red-400">{a.failedCount} failed</span>
                <span className="text-amber-400">{a.warningCount} warning</span>
                <span className="text-slate-400">{a.unknownCount} unknown</span>
              </div>
              <div className="space-y-1.5 border-t border-[var(--sm-border)] pt-2">
                {a.results.map((r) => (
                  <div key={r.ruleId} className="text-xs flex items-start justify-between gap-2">
                    <div>
                      <span className="font-medium">{r.name}: </span>
                      <span className="text-[var(--sm-muted)]">{r.evidence}</span>
                    </div>
                    <DataClassBadge dataClass={r.dataClass} />
                  </div>
                ))}
              </div>
              <a
                href={a.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-[var(--sm-cyan)] hover:underline"
              >
                Official guidelines <ExternalLink className="w-3 h-3" />
              </a>
            </SpotlightCard>
          ))}
        </div>
      )}

      {tab === "duplicates" && (
        <div className="space-y-3">
          <div className="rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-3 text-xs text-[var(--sm-muted)] flex flex-wrap items-center justify-between gap-3">
            <div className="w-20 h-16 rounded-lg bg-black/30 border border-[var(--sm-border)] shrink-0">
              <GlbModelStage
                modelUrl="/models/modules/duplicate-radar.glb"
                className="w-full h-16"
                cameraZ={3.4}
                fallbackLabel="Radar"
              />
            </div>
            <div className="flex items-start gap-2 flex-1 min-w-[240px]">
              <CopyCheck className="w-4 h-4 text-[var(--sm-cyan)] shrink-0 mt-0.5" />
              <span>
                Internal search checks your private library (exact SHA-256 + 64-bit dHash). External search queries permitted public APIs only (Wikimedia Commons); Adobe Stock / Shutterstock reverse-image search is unavailable without authorized integration.
              </span>
            </div>
            <button
              onClick={handleExternalSearch}
              disabled={busyAction !== null}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer disabled:opacity-50"
            >
              {busyAction === "external_dup" ? "Searching..." : "Run External Public Search"}
            </button>
          </div>
          {externalProviders.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              {externalProviders.map((p) => (
                <div
                  key={p.provider}
                  className="rounded-lg bg-[var(--sm-surface)] border border-[var(--sm-border)] p-2.5"
                >
                  <div className="font-semibold">
                    {p.provider} —{" "}
                    <span className={p.status === "connected" ? "text-emerald-400" : "text-slate-400"}>
                      {p.status}
                    </span>
                  </div>
                  <div className="text-[var(--sm-muted)] mt-0.5">{p.coverageNote}</div>
                </div>
              ))}
            </div>
          )}
          {duplicates.filter((d) => !d.dismissed).length === 0 ? (
            <p className="text-sm text-[var(--sm-muted)] py-4">
              No active exact or near-duplicate assets found in searched indexes.
            </p>
          ) : (
            duplicates
              .filter((d) => !d.dismissed)
              .map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{d.candidateFilename || d.candidateAssetId}</span>
                      <DataClassBadge dataClass={d.dataClass} />
                      <span className="text-xs font-semibold text-amber-400">
                        {d.similarityScore}% ({d.matchType.replace("_", " ")})
                      </span>
                    </div>
                    <p className="text-xs text-[var(--sm-muted)] mt-0.5">
                      Provider: {d.sourceProvider}
                      {d.hammingDistance !== null ? ` · Hamming distance: ${d.hammingDistance}/64` : ""}
                    </p>
                    {d.candidateUrl && (
                      <a
                        href={d.candidateUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--sm-cyan)] hover:underline mt-0.5"
                      >
                        View external source <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {d.candidateAssetId && (
                      <button
                        type="button"
                        onClick={() => setCompareCandidate(d)}
                        className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
                      >
                        Compare Side-by-Side
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/assets/${assetId}/duplicates`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ matchId: d.id, dismissed: true }),
                        });
                        await loadBundle();
                        setToast("Marked as not a match.");
                      }}
                      className="px-2.5 py-1 rounded text-[11px] text-[var(--sm-muted)] bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:text-[var(--sm-text)] cursor-pointer"
                    >
                      Not a Match
                    </button>
                  </div>
                </div>
              ))
          )}

          {compareCandidate && compareCandidate.candidateAssetId && (
            <div className="sm-holo-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>
                  Interactive Split &amp; Side-by-Side Comparison ({compareCandidate.similarityScore}%{" "}
                  {compareCandidate.matchType.replace("_", " ")})
                </span>
                <button
                  type="button"
                  onClick={() => setCompareCandidate(null)}
                  className="text-[var(--sm-muted)] hover:text-[var(--sm-text)] cursor-pointer"
                >
                  Close
                </button>
              </div>
              {/* Interactive Split Overlay Slider */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] text-[var(--sm-muted)]">
                  <span>Overlay Wipe Slider ({wipePct}%)</span>
                  <span>Left: Current · Right: Candidate</span>
                </div>
                <div className="relative h-56 rounded-xl overflow-hidden bg-black/40 border border-[var(--sm-border)]">
                  <img
                    src={`/api/assets/${compareCandidate.candidateAssetId}/file?variant=preview`}
                    alt={compareCandidate.candidateFilename || "Candidate"}
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                  <img
                    src={`/api/assets/${asset.id}/file?variant=preview`}
                    alt={asset.originalFilename}
                    style={{ clipPath: `inset(0 ${100 - wipePct}% 0 0)` }}
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                  <div
                    style={{ left: `${wipePct}%` }}
                    className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_10px_#22d3ee]"
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={wipePct}
                  onChange={(e) => setWipePct(Number(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ScoreCard({
  label,
  value,
  dataClass,
  subtitle,
  color = "#22d3ee",
}: {
  label: string;
  value: number | null;
  dataClass: "Verified" | "Observed" | "Estimated" | "Unknown";
  subtitle?: string;
  color?: string;
}) {
  return (
    <SpotlightCard className="p-3 flex items-center justify-between gap-2">
      <div className="min-w-0 space-y-1">
        <div className="text-[11px] font-medium text-[var(--sm-muted)]">{label}</div>
        <DataClassBadge dataClass={dataClass} />
        {subtitle && <div className="text-[10px] text-[var(--sm-muted)] truncate">{subtitle}</div>}
      </div>
      <RadialGauge value={value} size={52} stroke={5} color={color} />
    </SpotlightCard>
  );
}
