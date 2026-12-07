"use client";

import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import {
  Calendar,
  Copy,
  Lightbulb,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  TrendingUp,
  Upload,
} from "lucide-react";
import { DataClassBadge } from "./DataClassBadge";
import {
  RadialGauge,
  SpotlightCard,
} from "./motion/MotionPrimitives";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  { ssr: false }
);
import type {
  KeywordSuggestion,
  OpportunityRecord,
  TrendObservationRecord,
  TrendSourceRecord,
} from "@/lib/services/trend-service";

export function TrendIntelligencePanel() {
  const [sources, setSources] = useState<TrendSourceRecord[]>([]);
  const [observations, setObservations] = useState<TrendObservationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [showCsv, setShowCsv] = useState(false);
  const [csvText, setCsvText] = useState("topic,region,category,metric_name,metric_value\n");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/trends?q=${encodeURIComponent(query)}`);
      if (res.ok) {
        const data = (await res.json()) as {
          sources: TrendSourceRecord[];
          observations: TrendObservationRecord[];
        };
        setSources(data.sources);
        setObservations(data.observations);
      }
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRefresh() {
    setRefreshing(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/trends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh" }),
      });
      const data = (await res.json()) as {
        sources: TrendSourceRecord[];
        observations: TrendObservationRecord[];
        insertedCount: number;
        errors: string[];
      };
      setSources(data.sources);
      setObservations(data.observations);
      setStatusMsg(
        data.errors.length > 0
          ? `Collected ${data.insertedCount} signals with warnings: ${data.errors.join("; ")}`
          : `Collected ${data.insertedCount} live observed signals.`
      );
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCsvImport(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/trends", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "import_csv", csvText }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        inserted: number;
        sources: TrendSourceRecord[];
        observations: TrendObservationRecord[];
      };
      setSources(data.sources);
      setObservations(data.observations);
      setShowCsv(false);
      setStatusMsg(`Imported ${data.inserted} CSV trend observation(s).`);
    }
  }

  return (
    <div className="space-y-5">
      <div className="sm-holo-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-24 h-20 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
            <GlbModelStage
              modelUrl="/models/modules/trend-globe.glb"
              className="w-full h-20"
              cameraZ={3.3}
              fallbackLabel="3D Globe"
            />
          </div>
          <div>
            <h2 className="text-base font-semibold">Global Trend Intelligence</h2>
            <p className="text-xs text-[var(--sm-muted)]">
              Sourced exclusively from permitted public APIs/feeds (Wikimedia Pageviews, Google Trends RSS) and contributor CSV imports.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCsv((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import CSV
          </button>
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Fetching Live Sources..." : "Refresh Live Trends"}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-cyan)]/40 p-3 text-xs text-[var(--sm-cyan)]">
          {statusMsg}
        </div>
      )}

      {showCsv && (
        <form
          onSubmit={handleCsvImport}
          className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2"
        >
          <div className="text-xs font-medium">Paste CSV (topic,region,category,metric_name,metric_value)</div>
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
            Import Observations
          </button>
        </form>
      )}

      {/* Source Registry */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {sources.map((s) => (
          <div
            key={s.id}
            className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-3.5 space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold truncate">{s.name}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] ${
                  s.freshnessState === "fresh"
                    ? "bg-emerald-500/15 text-emerald-400"
                    : s.freshnessState === "error"
                    ? "bg-red-500/15 text-red-400"
                    : "bg-slate-500/15 text-slate-400"
                }`}
              >
                {s.freshnessState}
              </span>
            </div>
            <div className="text-[11px] text-[var(--sm-muted)]">
              {s.lastCollectedAt
                ? `Updated ${new Date(s.lastCollectedAt).toLocaleString()}`
                : "Never collected"}
            </div>
            {s.lastError && <div className="text-[11px] text-red-400 truncate">{s.lastError}</div>}
          </div>
        ))}
      </div>

      {/* Filter & Observations */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 absolute left-3 top-2.5 text-[var(--sm-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter observed topics..."
          className="w-full pl-9 pr-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
        />
      </div>

      {loading ? (
        <div className="py-10 text-center text-xs text-[var(--sm-muted)]">Loading trends...</div>
      ) : observations.length === 0 ? (
        <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-8 text-center text-xs text-[var(--sm-muted)]">
          No trend observations cached yet. Click <strong>Refresh Live Trends</strong> or import a CSV.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {observations.map((o) => (
            <SpotlightCard key={o.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm font-semibold tracking-tight">{o.topic}</div>
                <DataClassBadge dataClass={o.dataClass} />
              </div>
              <div className="text-xs text-[var(--sm-cyan)] font-semibold">
                {o.metricValue !== null
                  ? `${o.metricValue.toLocaleString()} ${o.metricUnit || ""}`.trim()
                  : o.metricName}
              </div>
              <div className="text-[11px] text-[var(--sm-muted)] flex items-center justify-between pt-1 border-t border-[var(--sm-border)]">
                <span>
                  {o.sourceName} · {o.region}
                </span>
                <span>{o.observedAt.slice(0, 10)}</span>
              </div>
            </SpotlightCard>
          ))}
        </div>
      )}
    </div>
  );
}

export function KeywordExplorerPanel() {
  const [seed, setSeed] = useState("");
  const [suggestions, setSuggestions] = useState<KeywordSuggestion[]>([]);
  const [collections, setCollections] = useState<
    Array<{ id: string; name: string; seedKeyword: string; terms: string[] }>
  >([]);

  async function search(q: string) {
    const res = await fetch(`/api/keywords?q=${encodeURIComponent(q)}`);
    if (res.ok) {
      const data = (await res.json()) as {
        suggestions: KeywordSuggestion[];
        collections: Array<{ id: string; name: string; seedKeyword: string; terms: string[] }>;
      };
      setSuggestions(data.suggestions);
      setCollections(data.collections);
    }
  }

  useEffect(() => {
    search("");
  }, []);

  async function handleSaveCollection() {
    if (!seed.trim() || suggestions.length === 0) return;
    await fetch("/api/keywords", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `${seed.trim()} Cluster`,
        seedKeyword: seed.trim(),
        terms: suggestions.map((s) => s.term),
      }),
    });
    await search(seed);
  }

  return (
    <div className="space-y-5">
      <div className="sm-holo-panel rounded-2xl p-4 flex items-center gap-4">
        <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
          <GlbModelStage
            modelUrl="/models/modules/keyword-network.glb"
            className="w-full h-16"
            cameraZ={3.4}
            fallbackLabel="3D Keywords"
          />
        </div>
        <div>
          <h2 className="text-base font-semibold">3D Keyword Network Explorer</h2>
          <p className="text-xs text-[var(--sm-muted)]">
            Discover observed trend terms and commercial long-tail clusters without fabricated search volume.
          </p>
        </div>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          search(seed);
        }}
        className="flex gap-2"
      >
        <input
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          placeholder="Enter a seed keyword (e.g. solar energy, remote work, abstract)..."
          className="flex-1 px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
        >
          Explore
        </button>
        {suggestions.length > 0 && (
          <button
            type="button"
            onClick={handleSaveCollection}
            className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] cursor-pointer"
          >
            Save Collection
          </button>
        )}
      </form>

      {suggestions.length > 0 && (
        <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] divide-y divide-[var(--sm-border)]">
          {suggestions.map((s, idx) => (
            <div key={idx} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-medium">{s.term}</span>
                <p className="text-[11px] text-[var(--sm-muted)]">{s.sourceNote}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[var(--sm-muted)]">
                  Competition: {s.competitionEstimate}
                </span>
                <DataClassBadge dataClass={s.dataClass} />
              </div>
            </div>
          ))}
        </div>
      )}

      {collections.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase text-[var(--sm-muted)]">
            Saved Keyword Collections
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {collections.map((c) => (
              <div
                key={c.id}
                className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-3 space-y-1.5"
              >
                <div className="text-xs font-semibold">{c.name}</div>
                <div className="flex flex-wrap gap-1">
                  {c.terms.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded text-[11px] bg-[var(--sm-elevated)]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function OpportunitiesAndIdeasPanel({
  mode,
  onSavedToPlanner,
}: {
  mode: "opportunities" | "ideas";
  onSavedToPlanner: () => void;
}) {
  const [opportunities, setOpportunities] = useState<OpportunityRecord[]>([]);
  const [ideas, setIdeas] = useState<
    Array<{
      id: string;
      title: string;
      concept: string;
      targetAssetTypes: string[];
      palette: string[];
      marketplaceFit: string[];
      rationale: string;
      dataClass: "Estimated" | "Observed";
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch("/api/opportunities")
      .then((r) => r.json())
      .then((d) => {
        setOpportunities(d.opportunities || []);
        setIdeas(d.ideas || []);
      })
      .finally(() => setLoading(false));
  }, []);

  async function saveBriefToPlanner(title: string, notes: string, marketplaces: string[]) {
    await fetch("/api/planner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        columnStatus: "To Create",
        marketplaces,
        notes,
      }),
    });
    setSavedToast(`Saved "${title}" to Upload Planner.`);
    onSavedToPlanner();
  }

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center text-xs text-[var(--sm-muted)]">
        <Loader2 className="w-4 h-4 animate-spin mr-2" /> Generating signals...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="sm-holo-panel rounded-2xl p-4 flex items-center gap-4">
        <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
          <GlbModelStage
            modelUrl={
              mode === "opportunities"
                ? "/models/dashboard/ai-insights.glb"
                : "/models/modules/idea-core.glb"
            }
            className="w-full h-16"
            cameraZ={3.3}
            fallbackLabel="3D Engine"
          />
        </div>
        <div>
          <h2 className="text-base font-semibold">
            {mode === "opportunities" ? "Opportunity Finder Radar" : "Daily AI Content Ideas Core"}
          </h2>
          <p className="text-xs text-[var(--sm-muted)]">
            {mode === "opportunities"
              ? "Ranked creation opportunities derived from stored observed trend signals and calendar dates."
              : "Actionable stock briefs with color palettes and marketplace fit grounded in current signals."}
          </p>
        </div>
      </div>
      {savedToast && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300">
          {savedToast}
        </div>
      )}

      {mode === "opportunities" ? (
        opportunities.length === 0 ? (
          <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-8 text-center text-xs text-[var(--sm-muted)]">
            Refresh Trend Intelligence first to score live opportunities.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {opportunities.map((o) => (
              <SpotlightCard key={o.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[var(--sm-cyan)] shrink-0" />
                      <h3 className="text-sm font-semibold">{o.concept}</h3>
                    </div>
                    <DataClassBadge dataClass={o.dataClass} />
                  </div>
                  <RadialGauge value={o.opportunityScore} size={54} stroke={5} color="#8b5cf6" />
                </div>
                <p className="text-xs text-[var(--sm-muted)]">{o.rationale}</p>
                <div className="flex flex-wrap gap-3 text-[11px] text-[var(--sm-muted)]">
                  <span>Competition: {o.competitionEstimate}</span>
                  <span>· {o.freshness}</span>
                </div>
                <button
                  onClick={() =>
                    saveBriefToPlanner(o.concept, o.rationale, o.targetMarketplaces)
                  }
                  className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
                >
                  Save Brief to Planner
                </button>
              </SpotlightCard>
            ))}
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {ideas.map((idea) => (
            <SpotlightCard key={idea.id} className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-amber-400 shrink-0" />
                  <h3 className="text-sm font-semibold">{idea.title}</h3>
                </div>
                <DataClassBadge dataClass={idea.dataClass} />
              </div>
              <p className="text-xs">{idea.concept}</p>
              <p className="text-[11px] text-[var(--sm-muted)]">{idea.rationale}</p>
              <div className="flex items-center gap-1.5">
                {idea.palette.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(hex)}
                    className="w-5 h-5 rounded-md border border-white/25 hover:scale-110 transition cursor-pointer"
                    style={{ backgroundColor: hex }}
                    title={`Copy ${hex}`}
                  />
                ))}
                <span className="text-[11px] text-[var(--sm-muted)] ml-2">
                  {idea.marketplaceFit.join(", ")}
                </span>
              </div>
              <button
                onClick={() =>
                  saveBriefToPlanner(idea.title, idea.concept, idea.marketplaceFit)
                }
                className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
              >
                Add to Upload Planner
              </button>
            </SpotlightCard>
          ))}
        </div>
      )}
    </div>
  );
}

export function TrendCalendarPanel({ onSavedToPlanner }: { onSavedToPlanner: () => void }) {
  const [events, setEvents] = useState<
    Array<{
      id: string;
      title: string;
      eventDate: string;
      region: string;
      category: string;
      leadTimeDays: number;
      assetTypes: string[];
      source: string;
    }>
  >([]);
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");

  useEffect(() => {
    fetch("/api/calendar")
      .then((r) => r.json())
      .then((d) => setEvents(d.events || []));
  }, []);

  async function handleAddEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !eventDate) return;
    const res = await fetch("/api/calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim(), eventDate }),
    });
    if (res.ok) {
      const d = (await res.json()) as { events: typeof events };
      setEvents(d.events);
      setTitle("");
      setEventDate("");
    }
  }

  async function sendToPlanner(ev: (typeof events)[number]) {
    await fetch("/api/planner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: `${ev.title} (${ev.eventDate})`,
        columnStatus: "To Create",
        dueDate: ev.eventDate,
        notes: `Lead time: ${ev.leadTimeDays} days. Asset types: ${ev.assetTypes.join(", ")}`,
      }),
    });
    onSavedToPlanner();
  }

  return (
    <div className="space-y-4">
      <div className="sm-holo-panel rounded-2xl p-4 flex items-center gap-4">
        <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
          <GlbModelStage
            modelUrl="/models/dashboard/publishing-calendar.glb"
            className="w-full h-16"
            cameraZ={3.4}
            fallbackLabel="3D Calendar"
          />
        </div>
        <div>
          <h2 className="text-base font-semibold">3D Seasonal Trend Calendar</h2>
          <p className="text-xs text-[var(--sm-muted)]">
            Plan uploads ahead of regional and global seasonal peaks with recommended lead times.
          </p>
        </div>
      </div>
      <form onSubmit={handleAddEvent} className="flex flex-wrap gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add custom seasonal event..."
          className="flex-1 min-w-[200px] px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
        />
        <input
          type="date"
          value={eventDate}
          onChange={(e) => setEventDate(e.target.value)}
          className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add Event
        </button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {events.map((ev) => (
          <div
            key={ev.id}
            className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[var(--sm-violet)] shrink-0" />
                <h3 className="text-sm font-semibold">{ev.title}</h3>
              </div>
              <span className="text-xs font-mono text-[var(--sm-cyan)]">{ev.eventDate}</span>
            </div>
            <div className="text-xs text-[var(--sm-muted)]">
              {ev.region} · Prep lead time: {ev.leadTimeDays} days
            </div>
            <div className="text-[11px] text-[var(--sm-muted)]">
              Suggested: {ev.assetTypes.join(", ")} · Source: {ev.source}
            </div>
            <button
              onClick={() => sendToPlanner(ev)}
              className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
            >
              Send Brief to Planner
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
