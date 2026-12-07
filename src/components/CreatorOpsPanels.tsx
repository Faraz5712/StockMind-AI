"use client";

import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  DollarSign,
  FileCode2,
  Lock,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wrench,
} from "lucide-react";
import type { AssetRecord, EarningsRecord, RejectionRecord } from "@/lib/types";
import type { VectorStructuralDetails } from "@/lib/services/vector-lab-service";
import { AnimatedCounter, SpotlightCard } from "./motion/MotionPrimitives";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  { ssr: false }
);

export function VectorLabPanel({ assets }: { assets: AssetRecord[] }) {
  const vectorAssets = assets.filter((a) => a.assetKind === "vector");
  const [selectedId, setSelectedId] = useState<string>(vectorAssets[0]?.id || "");
  const [details, setDetails] = useState<VectorStructuralDetails | null>(null);
  const [repairMsg, setRepairMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && vectorAssets[0]) {
      setSelectedId(vectorAssets[0].id);
    }
  }, [vectorAssets, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    fetch(`/api/vector-lab?assetId=${encodeURIComponent(selectedId)}`)
      .then((r) => r.json())
      .then((d) => setDetails(d));
  }, [selectedId]);

  async function handleRepair() {
    if (!selectedId) return;
    setRepairMsg(null);
    const res = await fetch("/api/vector-lab", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetId: selectedId }),
    });
    const data = (await res.json()) as {
      repair?: { changes: string[]; toolVersion: string };
      details?: VectorStructuralDetails;
      error?: string;
    };
    if (res.ok && data.details) {
      setDetails(data.details);
      setRepairMsg(`Created safe derivative repair copy (${data.repair?.toolVersion}). Original untouched.`);
    } else {
      setRepairMsg(data.error || "Repair failed.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="sm-holo-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-24 h-20 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
            <GlbModelStage
              modelUrl="/models/modules/vector-geometry.glb"
              className="w-full h-20"
              cameraZ={3.4}
              fallbackLabel="3D Vector"
            />
          </div>
          <div>
            <h2 className="text-base font-semibold">Vector Intelligence Lab</h2>
            <p className="text-xs text-[var(--sm-muted)]">
              Deterministic SVG structural preflight, PDF/AI/EPS inspection, and safe derivative repair copies. Originals are never modified.
            </p>
          </div>
        </div>
        {vectorAssets.length > 0 && (
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
          >
            {vectorAssets.map((v) => (
              <option key={v.id} value={v.id}>
                {v.originalFilename} ({v.extension.toUpperCase()})
              </option>
            ))}
          </select>
        )}
      </div>

      {vectorAssets.length === 0 ? (
        <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-10 text-center text-xs text-[var(--sm-muted)]">
          Upload an SVG, EPS, PDF, or AI vector asset in Upload Studio to inspect it here.
        </div>
      ) : details ? (
        <SpotlightCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-5 h-5 text-[var(--sm-cyan)]" />
              <span className="text-sm font-semibold">{details.filename}</span>
              <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--sm-elevated)] border border-[var(--sm-border)]">
                {details.format} · {details.inspectionLevel}
              </span>
            </div>
            {details.parseable && details.inspectionLevel === "full_svg" && (
              <button
                onClick={handleRepair}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs sm-btn-primary cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" /> Create Safe Repair Copy
              </button>
            )}
          </div>

          {details.inspectionLevel === "full_svg" && (
            <div className="rounded-xl bg-black/40 border border-[var(--sm-border)] p-4 flex items-center justify-center h-52 overflow-hidden">
              <img
                src={`/api/assets/${details.assetId}/file?variant=preview`}
                alt={details.filename}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          )}

          <p className="text-xs text-[var(--sm-muted)]">{details.limitationsNote}</p>

          {repairMsg && (
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300">
              {repairMsg}
            </div>
          )}

          {details.parseable && details.inspectionLevel === "full_svg" && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <StatTile label="viewBox" value={details.viewBox || "Missing"} />
              <StatTile label="<path> nodes" value={String(details.pathCount)} />
              <StatTile label="Basic shapes" value={String(details.shapeCount)} />
              <StatTile label="Unoutlined <text>" value={String(details.textCount)} />
              <StatTile label="Embedded <image>" value={String(details.embeddedRasterCount)} />
              <StatTile label="<clipPath>" value={String(details.clipPathCount)} />
              <StatTile label="External HTTP refs" value={String(details.externalRefCount)} />
              <StatTile label="Opacity attrs" value={String(details.opacityUsageCount)} />
              <StatTile label="Valid </svg>" value={details.hasClosingSvgTag ? "Yes" : "No"} />
              <StatTile label="Repair copies" value={String(details.repairs.length)} />
            </div>
          )}

          {details.parseable && details.pdfMetadata && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <StatTile label="Pages / Artboards" value={String(details.pdfMetadata.pageCount)} />
              <StatTile label="Artboard (pt)" value={details.pdfMetadata.artboardPoints || "Unknown"} />
              <StatTile label="Creator" value={details.pdfMetadata.creator || "Not specified"} />
              <StatTile label="Producer" value={details.pdfMetadata.producer || "Not specified"} />
            </div>
          )}

          {details.parseable && details.epsMetadata && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <StatTile label="BoundingBox" value={details.epsMetadata.boundingBox || "Not found"} />
              <StatTile label="HiResBoundingBox" value={details.epsMetadata.hiResBoundingBox || "Not found"} />
              <StatTile label="Creator" value={details.epsMetadata.creator || "Not specified"} />
              <StatTile label="DocumentFonts" value={details.epsMetadata.documentFonts || "None listed"} />
            </div>
          )}

          {details.repairs.length > 0 && (
            <div className="pt-3 border-t border-[var(--sm-border)] space-y-2">
              <div className="text-xs font-semibold">Derivative Repair Audit Trail</div>
              {details.repairs.map((r) => (
                <div key={r.id} className="text-xs bg-[var(--sm-elevated)] p-2.5 rounded-lg flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-[11px] text-[var(--sm-cyan)]">
                      {r.toolVersion} · {new Date(r.createdAt).toLocaleString()}
                    </div>
                    <ul className="mt-1 list-disc list-inside text-[var(--sm-muted)]">
                      {r.changes.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                  <a
                    href={`/api/vector-lab?downloadRepairId=${encodeURIComponent(r.id)}`}
                    className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-surface)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] shrink-0"
                  >
                    Download Repaired SVG
                  </a>
                </div>
              ))}
            </div>
          )}
        </SpotlightCard>
      ) : null}
    </div>
  );
}

export function RejectionAnalyzerPanel({ assets = [] }: { assets?: AssetRecord[] }) {
  const [items, setItems] = useState<RejectionRecord[]>([]);
  const [patterns, setPatterns] = useState<Array<{ category: string; count: number }>>([]);
  const [marketplace, setMarketplace] = useState("Adobe Stock");
  const [assetId, setAssetId] = useState<string>("");
  const [rawReason, setRawReason] = useState("");
  const [lastChecklist, setLastChecklist] = useState<string[]>([]);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/rejections")
      .then((r) => r.json())
      .then((d) => {
        setItems(d.items || []);
        setPatterns(d.patterns || []);
      });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rawReason.trim()) return;
    const res = await fetch("/api/rejections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        marketplace,
        assetId: assetId || null,
        rawReason: rawReason.trim(),
      }),
    });
    if (res.ok) {
      const d = await res.json();
      setItems(d.items || []);
      setPatterns(d.patterns || []);
      setLastChecklist(d.created?.checklist || []);
      setRawReason("");
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/rejections?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      const d = await res.json();
      setItems(d.items || []);
      setPatterns(d.patterns || []);
    }
  }

  return (
    <div className="space-y-5">
      <div className="sm-holo-panel rounded-2xl p-4 flex items-center gap-4">
        <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
          <GlbModelStage
            modelUrl="/models/modules/scanner-rig.glb"
            className="w-full h-16"
            cameraZ={3.3}
            fallbackLabel="3D Diagnostics"
          />
        </div>
        <div>
          <h2 className="text-base font-semibold">Rejection Diagnostic Analyzer &amp; OCR</h2>
          <p className="text-xs text-[var(--sm-muted)]">
            Extract text from rejection screenshots via local Tesseract OCR, normalize root causes, and track repeated patterns.
          </p>
        </div>
      </div>
      <form
        onSubmit={handleSubmit}
        className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-3"
      >
        <div className="text-sm font-semibold">Log Marketplace Rejection</div>
        <div className="flex flex-wrap gap-2">
          <select
            value={marketplace}
            onChange={(e) => setMarketplace(e.target.value)}
            className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
          >
            <option>Adobe Stock</option>
            <option>Shutterstock</option>
            <option>Freepik</option>
            <option>Vecteezy</option>
            <option>iStock / Getty</option>
            <option>Dreamstime</option>
          </select>
          {assets.length > 0 && (
            <select
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
              className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] max-w-[200px]"
            >
              <option value="">Link asset (optional)</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.originalFilename}
                </option>
              ))}
            </select>
          )}
          <input
            value={rawReason}
            onChange={(e) => setRawReason(e.target.value)}
            placeholder="Paste marketplace rejection reason (e.g. 'Out of focus', 'Trademark visible')..."
            className="flex-1 min-w-[240px] px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
          >
            Analyze & Log
          </button>
          <label className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer">
            Extract from Screenshot (OCR)
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setOcrStatus("Running local Tesseract OCR...");
                const form = new FormData();
                form.append("file", f);
                const r = await fetch("/api/rejections/ocr", { method: "POST", body: form });
                const d = (await r.json()) as {
                  ok?: boolean;
                  text?: string;
                  confidence?: number | null;
                  error?: string;
                };
                if (r.ok && d.text) {
                  setRawReason(d.text);
                  setOcrStatus(
                    `OCR extracted (${d.confidence ?? "?"}% confidence). Review and edit text before saving.`
                  );
                } else {
                  setOcrStatus(d.error || "Could not extract text from screenshot.");
                }
              }}
            />
          </label>
        </div>
        {ocrStatus && (
          <div className="text-[11px] text-[var(--sm-cyan)]">{ocrStatus}</div>
        )}
        {lastChecklist.length > 0 && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-300">
            <div className="font-semibold mb-1">Corrective Checklist:</div>
            {lastChecklist.map((c, i) => (
              <div key={i}>• {c}</div>
            ))}
          </div>
        )}
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2">
          <h3 className="text-xs font-semibold uppercase text-[var(--sm-muted)]">
            Repeated Pattern Summary
          </h3>
          {patterns.length === 0 ? (
            <p className="text-xs text-[var(--sm-muted)]">No rejections logged yet.</p>
          ) : (
            patterns.map((p) => {
              const pct = items.length > 0 ? Math.round((p.count / items.length) * 100) : 0;
              return (
                <div key={p.category} className="space-y-1 text-xs py-1">
                  <div className="flex justify-between">
                    <span>{p.category}</span>
                    <span className="font-semibold text-[var(--sm-cyan)]">
                      {p.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--sm-elevated)] overflow-hidden">
                    <div className="h-full bg-amber-400" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="lg:col-span-8 rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] divide-y divide-[var(--sm-border)]">
          {items.length === 0 ? (
            <div className="p-6 text-xs text-[var(--sm-muted)]">No logged rejections.</div>
          ) : (
            items.map((r) => (
              <div key={r.id} className="p-3.5 flex items-start justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold">
                    {r.marketplace} · <span className="text-amber-400">{r.normalizedCategory}</span>
                  </div>
                  <p className="text-[var(--sm-muted)] mt-0.5">{r.rawReason}</p>
                </div>
                <button
                  onClick={() => handleDelete(r.id)}
                  className="text-red-400 hover:opacity-80 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function PortfolioAnalyticsPanel() {
  const [data, setData] = useState<{
    totalAssets: number;
    metadataCoverage: number;
    avgScores: { avgTechnical: number | null; avgMetadata: number | null; avgOverall: number | null };
    byKind: Array<{ label: string; count: number }>;
    byStatus: Array<{ label: string; count: number }>;
    topFindings: Array<{ title: string; severity: string; count: number }>;
    marketplaceReadiness: Array<{ marketplace: string; avgReadiness: number | null; evaluated: number }>;
  } | null>(null);

  useEffect(() => {
    fetch("/api/analytics")
      .then((r) => r.json())
      .then(setData);
  }, []);

  if (!data) return <div className="py-10 text-xs text-[var(--sm-muted)]">Loading analytics...</div>;

  return (
    <div className="space-y-5">
      <div className="sm-holo-panel rounded-2xl p-4 flex items-center gap-4">
        <div className="w-24 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
          <GlbModelStage
            modelUrl="/models/dashboard/performance-analytics.glb"
            className="w-full h-16"
            cameraZ={3.5}
            fallbackLabel="3D Analytics"
          />
        </div>
        <div>
          <h2 className="text-base font-semibold">3D Portfolio Analytics Engine</h2>
          <p className="text-xs text-[var(--sm-muted)]">
            Real SQLite aggregations across asset coverage, quality scores, top findings, and agency readiness.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Total Portfolio Assets" value={String(data.totalAssets)} />
        <StatTile label="Assets With Metadata" value={String(data.metadataCoverage)} />
        <StatTile
          label="Avg Technical Score"
          value={data.avgScores.avgTechnical !== null ? `${data.avgScores.avgTechnical}/100` : "—"}
        />
        <StatTile
          label="Avg Overall Readiness"
          value={data.avgScores.avgOverall !== null ? `${data.avgScores.avgOverall}/100` : "—"}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <BarChart3 className="w-4 h-4 text-[var(--sm-cyan)]" />
            Readiness by Marketplace
          </div>
          {data.marketplaceReadiness.length === 0 ? (
            <p className="text-xs text-[var(--sm-muted)]">Analyze assets to populate readiness metrics.</p>
          ) : (
            data.marketplaceReadiness.map((m) => (
              <div key={m.marketplace} className="space-y-1 text-xs py-1">
                <div className="flex justify-between">
                  <span>{m.marketplace}</span>
                  <span>
                    {m.avgReadiness !== null ? `${m.avgReadiness}%` : "N/A"} ({m.evaluated} assets)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--sm-elevated)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--sm-cyan)] transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, m.avgReadiness ?? 0))}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>

        <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            Top Inspection Findings
          </div>
          {data.topFindings.length === 0 ? (
            <p className="text-xs text-[var(--sm-muted)]">No warnings or critical findings yet.</p>
          ) : (
            data.topFindings.map((f, i) => (
              <div key={i} className="flex justify-between text-xs py-1">
                <span className="truncate pr-2">{f.title}</span>
                <span className="font-semibold">{f.count}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function EarningsTrackerPanel() {
  const [items, setItems] = useState<EarningsRecord[]>([]);
  const [totals, setTotals] = useState<
    Array<{ currency: string; totalAmount: number; totalDownloads: number }>
  >([]);
  const [marketplace, setMarketplace] = useState("Adobe Stock");
  const [amount, setAmount] = useState("");
  const [downloads, setDownloads] = useState("1");
  const [periodDate, setPeriodDate] = useState(new Date().toISOString().slice(0, 10));
  const [showCsv, setShowCsv] = useState(false);
  const [csvText, setCsvText] = useState(
    "marketplace,amount,currency,downloads,period_date,notes\nAdobe Stock,12.50,USD,4,2026-12-01,Monthly payout"
  );
  const [targetCurrency, setTargetCurrency] = useState("USD");
  const [fxInfo, setFxInfo] = useState<{
    convertedTotal: number | null;
    fx: { source: string; rateDate: string; fetchedAt: string; freshness: string; error: string | null };
  } | null>(null);

  const load = useCallback(() => {
    fetch("/api/earnings")
      .then((r) => r.json())
      .then((d) => {
        setItems(d.items || []);
        setTotals(d.totalsByCurrency || []);
      });
    fetch(`/api/earnings/fx?target=${encodeURIComponent(targetCurrency)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setFxInfo(d);
      });
  }, [targetCurrency]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!amount) return;
    await fetch("/api/earnings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "manual",
        marketplace,
        amount: Number(amount),
        downloads: Number(downloads || 0),
        periodDate,
      }),
    });
    setAmount("");
    load();
  }

  async function handleDelete(id: string) {
    await fetch(`/api/earnings?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    load();
  }

  async function handleCsvImport(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/earnings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "csv_import", csvText }),
    });
    if (res.ok) {
      setShowCsv(false);
      load();
    }
  }

  return (
    <div className="space-y-5">
      <div className="sm-holo-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
            <GlbModelStage
              modelUrl="/models/modules/financial-vault.glb"
              className="w-full h-16"
              cameraZ={3.2}
              fallbackLabel="3D Vault"
            />
          </div>
          <span className="text-xs text-[var(--sm-muted)] max-w-xl">
            Personal contributor ledger with live ECB/Frankfurter FX conversion. Every record retains its source (<code>manual</code> or{" "}
            <code>csv_import</code>).
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowCsv((v) => !v)}
          className="px-3 py-1.5 rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] text-[var(--sm-text)] cursor-pointer"
        >
          {showCsv ? "Close CSV Import" : "Import Earnings CSV"}
        </button>
      </div>

      {showCsv && (
        <form
          onSubmit={handleCsvImport}
          className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2"
        >
          <div className="text-xs font-medium">
            Paste CSV (marketplace,amount,currency,downloads,period_date,notes)
          </div>
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-2.5 rounded-lg text-xs font-mono bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
          >
            Import CSV Rows
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        {totals.length === 0 ? (
          <StatTile label="Recorded Earnings" value="$0.00" />
        ) : (
          totals.map((t) => (
            <StatTile
              key={t.currency}
              label={`Original (${t.currency})`}
              value={`${t.totalAmount.toFixed(2)} ${t.currency} (${t.totalDownloads} dl)`}
            />
          ))
        )}
        <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--sm-muted)]">
            <span>Converted Total</span>
            <select
              value={targetCurrency}
              onChange={(e) => setTargetCurrency(e.target.value)}
              className="bg-[var(--sm-elevated)] border border-[var(--sm-border)] rounded px-1.5 py-0.5 text-[11px]"
            >
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
              <option value="CAD">CAD</option>
              <option value="AUD">AUD</option>
            </select>
          </div>
          <div className="text-base font-semibold">
            {fxInfo?.convertedTotal !== null && fxInfo?.convertedTotal !== undefined
              ? `${fxInfo.convertedTotal.toFixed(2)} ${targetCurrency}`
              : "Unavailable"}
          </div>
          {fxInfo && (
            <div className="text-[10px] text-[var(--sm-muted)]">
              {fxInfo.fx.source} · {fxInfo.fx.freshness}
              {fxInfo.fx.rateDate ? ` (${fxInfo.fx.rateDate})` : ""}
            </div>
          )}
        </div>
      </div>

      <form
        onSubmit={handleAdd}
        className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 flex flex-wrap gap-2"
      >
        <select
          value={marketplace}
          onChange={(e) => setMarketplace(e.target.value)}
          className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
        >
          <option>Adobe Stock</option>
          <option>Shutterstock</option>
          <option>Freepik</option>
          <option>Vecteezy</option>
          <option>iStock / Getty</option>
          <option>Dreamstime</option>
        </select>
        <input
          type="number"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Amount (USD)"
          className="w-32 px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
        />
        <input
          type="number"
          value={downloads}
          onChange={(e) => setDownloads(e.target.value)}
          placeholder="Downloads"
          className="w-28 px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
        />
        <input
          type="date"
          value={periodDate}
          onChange={(e) => setPeriodDate(e.target.value)}
          className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add Entry
        </button>
      </form>

      <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] divide-y divide-[var(--sm-border)]">
        {items.length === 0 ? (
          <div className="p-6 text-xs text-[var(--sm-muted)]">No earnings recorded yet.</div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="p-3 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-400" />
                <div>
                  <span className="font-semibold">{item.marketplace}</span> ·{" "}
                  <span>
                    {item.amount.toFixed(2)} {item.currency}
                  </span>{" "}
                  · <span className="text-[var(--sm-muted)]">{item.downloads} downloads</span>
                  <div className="text-[11px] text-[var(--sm-muted)]">
                    {item.periodDate} · Source: {item.source}
                  </div>
                </div>
              </div>
              <button
                onClick={() => handleDelete(item.id)}
                className="text-red-400 hover:opacity-80 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function HelpCenterPanel() {
  const guides = [
    {
      title: "Data Truth Labels (Verified / Observed / Estimated / Unknown)",
      updated: "2026-01-15",
      body: "Verified checks come from deterministic file headers, SHA-256, or official rule limits. Observed comes from timestamped public feeds. Estimated indicates AI vision/metadata inference. Unknown means no automated check is possible (e.g. legal model/property releases).",
    },
    {
      title: "Vector Preflight & Safe Repair Copies",
      updated: "2026-01-15",
      body: "Original uploaded files are immutable. SVG structural checks verify viewBox, unoutlined <text>, embedded <image> tags, and strip <script>/event handlers. Automated repairs always write a separate derivative file.",
    },
    {
      title: "Marketplace Readiness vs. Approval",
      updated: "2026-01-15",
      body: "Readiness scores estimate technical and metadata compatibility against documented agency rules. StockMind AI never guarantees marketplace acceptance.",
    },
  ];

  return (
    <div className="space-y-4">
      {guides.map((g) => (
        <div
          key={g.title}
          className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-1.5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="w-4 h-4 text-[var(--sm-cyan)]" />
              {g.title}
            </div>
            <span className="text-[11px] text-[var(--sm-muted)]">Updated {g.updated}</span>
          </div>
          <p className="text-xs text-[var(--sm-muted)] leading-relaxed">{g.body}</p>
        </div>
      ))}
    </div>
  );
}

export function AccountSecurityPanel() {
  const [user, setUser] = useState<{ email: string; displayName: string; role: string } | null>(
    null
  );
  const [hasUsers, setHasUsers] = useState(false);
  const [mode, setMode] = useState<"login" | "register">("register");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/auth")
      .then((r) => r.json())
      .then((d) => {
        setUser(d.user || null);
        setHasUsers(Boolean(d.hasRegisteredUsers));
        if (d.hasRegisteredUsers) setMode("login");
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        mode === "register"
          ? { action: "register", email, displayName, password }
          : { action: "login", email, password }
      ),
    });
    const d = await res.json();
    if (!res.ok) {
      setMsg(d.error || "Authentication failed.");
      return;
    }
    setUser(d.user);
    setPassword("");
    setMsg("Authenticated with HTTP-only signed session cookie.");
    load();
  }

  async function handleLogout() {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    setUser(null);
    setMsg("Signed out.");
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Lock className="w-4 h-4 text-[var(--sm-cyan)]" />
          Contributor Authentication & Session Security
        </div>
        <p className="text-xs text-[var(--sm-muted)]">
          Passwords are hashed with <code>crypto.scryptSync</code> (salted) and sessions use SHA-256 hashed tokens in HTTP-only cookies.
          {!hasUsers && !user && " Currently running in local single-contributor mode; register an account below to enable sign-in."}
        </p>

        {msg && (
          <div className="rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-cyan)]/40 p-2.5 text-xs text-[var(--sm-cyan)]">
            {msg}
          </div>
        )}

        {user ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 text-xs">
              <UserCheck className="w-4 h-4 text-emerald-400" />
              <span>
                Signed in as <strong>{user.displayName}</strong> ({user.email}) · Role: {user.role}
              </span>
            </div>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-red-500/15 text-red-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3 pt-2 max-w-md">
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setMode("login")}
                className={`px-3 py-1 rounded-lg cursor-pointer ${
                  mode === "login" ? "bg-[var(--sm-cyan)] text-slate-950 font-medium" : "bg-[var(--sm-elevated)]"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setMode("register")}
                className={`px-3 py-1 rounded-lg cursor-pointer ${
                  mode === "register" ? "bg-[var(--sm-cyan)] text-slate-950 font-medium" : "bg-[var(--sm-elevated)]"
                }`}
              >
                Create Account
              </button>
            </div>
            {mode === "register" && (
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Display Name"
                required
                className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
              />
            )}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              required
              className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (min 8 characters)"
              minLength={8}
              required
              className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
            >
              {mode === "register" ? "Create Contributor Account" : "Sign In"}
            </button>
          </form>
        )}
      </div>

      <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 text-xs text-[var(--sm-muted)] space-y-1">
        <div className="font-semibold text-[var(--sm-text)] flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400" /> Active Security Controls
        </div>
        <div>• Magic-byte upload validation + SVG script/event-handler sanitization</div>
        <div>• Private asset storage served with <code>Cache-Control: private, no-store</code></div>
        <div>• Automatic 256-bit master key + AES-256-GCM encrypted API credentials</div>
      </div>
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  const numericOnly = /^[0-9]+$/.test(value.trim());
  return (
    <SpotlightCard className="p-3.5">
      <div className="text-[11px] text-[var(--sm-muted)]">{label}</div>
      <div className="text-base font-semibold mt-0.5 truncate">
        {numericOnly ? <AnimatedCounter value={Number(value)} /> : value}
      </div>
    </SpotlightCard>
  );
}
