"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import * as THREE from "three";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CopyCheck,
  Cpu,
  FileCheck2,
  Globe,
  Sparkles,
  TrendingUp,
  UploadCloud,
} from "lucide-react";
import {
  AnimatedCounter,
  AnimatedTabs,
  SpotlightCard,
  StaggerGrid,
  StaggerItem,
} from "./motion/MotionPrimitives";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-36 flex items-center justify-center text-[11px] text-[var(--sm-muted)]">
        Loading 3D GLB...
      </div>
    ),
  }
);

export interface DashboardPayload {
  kpis: {
    totalAssets: number;
    analyzedAssets: number;
    needsAttention: number;
    queuedJobs: number;
    metadataCompletedAssets?: number;
    avgReadiness?: number | null;
  };
  recentAssets: Array<{
    id: string;
    original_filename: string;
    asset_kind: string;
    detected_mime: string;
    width: number | null;
    height: number | null;
    megapixels: number | null;
    status: string;
    created_at: string;
  }>;
  recentJobs: Array<{
    id: string;
    asset_id: string | null;
    job_type: string;
    status: string;
    stage: string;
    message: string;
    provider: string | null;
    model_id: string | null;
    error_safe: string | null;
    created_at: string;
  }>;
  readinessSummary: Array<{
    marketplace_id: string;
    marketplace_name: string;
    status: string;
    count: number;
  }>;
  activitySeries?: Array<{ day: string; uploaded: number; analyzed: number }>;
  topInsights?: Array<{
    title: string;
    severity: string;
    recommendation: string | null;
    asset_id: string;
    original_filename: string;
  }>;
  calendarEvents?: Array<{
    id: string;
    title: string;
    event_date: string;
    region: string;
    category: string;
  }>;
  trendSources?: Array<{
    id: string;
    name: string;
    freshness_state: string;
    last_collected_at: string | null;
  }>;
  groq: {
    configured: boolean;
    visionModel: string;
    textModel: string;
  };
}

export function DashboardOverview({
  dashboard,
  onNavigate,
  onInspectAsset,
}: {
  dashboard: DashboardPayload | null;
  onNavigate: (section: string) => void;
  onInspectAsset: (id: string) => void;
}) {
  const [timeRange, setTimeRange] = useState<"all" | "year" | "month" | "week" | "today">("all");
  const [hoveredDonut, setHoveredDonut] = useState<string | null>(null);
  const [calMonthOffset, setCalMonthOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const kpis = dashboard?.kpis ?? {
    totalAssets: 0,
    analyzedAssets: 0,
    needsAttention: 0,
    queuedJobs: 0,
    metadataCompletedAssets: 0,
    avgReadiness: null,
  };

  const inProgressCount = Math.max(
    0,
    kpis.totalAssets - kpis.analyzedAssets - kpis.needsAttention
  );

  // Real system state for central AI Intelligence Core
  const coreState =
    kpis.queuedJobs > 0
      ? "analyzing"
      : kpis.needsAttention > 0
      ? "warning"
      : kpis.analyzedAssets > 0
      ? "ready"
      : "idle";

  const onCoreUpdate = useCallback(
    (scene: THREE.Scene, t: number) => {
      const inner = scene.getObjectByName("Core_Inner") as THREE.Mesh | undefined;
      if (inner && inner.material instanceof THREE.MeshStandardMaterial) {
        if (coreState === "analyzing") {
          inner.material.emissive.setHex(0x22d3ee);
          inner.material.emissiveIntensity = 1.1 + Math.sin(t * 6) * 0.45;
        } else if (coreState === "warning") {
          inner.material.emissive.setHex(0xfbbf24);
          inner.material.emissiveIntensity = 0.9 + Math.sin(t * 3) * 0.25;
        } else if (coreState === "ready") {
          inner.material.emissive.setHex(0x34d399);
          inner.material.emissiveIntensity = 0.8;
        } else {
          inner.material.emissive.setHex(0x3b82f6);
          inner.material.emissiveIntensity = 0.75;
        }
      }
    },
    [coreState]
  );

  const onPerfUpdate = useCallback(
    (scene: THREE.Scene) => {
      const total = Math.max(1, kpis.totalAssets);
      const ratios = [
        Math.min(1.4, Math.max(0.25, kpis.totalAssets > 0 ? 1.0 : 0.25)),
        Math.min(1.4, Math.max(0.25, kpis.analyzedAssets / total)),
        Math.min(1.4, Math.max(0.25, (kpis.metadataCompletedAssets ?? 0) / total)),
        Math.min(1.4, Math.max(0.25, (kpis.avgReadiness ?? 25) / 100)),
      ];
      ratios.forEach((r, i) => {
        const bar = scene.getObjectByName(`Bar_${i}`);
        if (bar) {
          bar.scale.y += (r - bar.scale.y) * 0.1;
          bar.position.y = -0.68 + bar.scale.y * 0.5;
        }
      });
    },
    [kpis.totalAssets, kpis.analyzedAssets, kpis.metadataCompletedAssets, kpis.avgReadiness]
  );

  const onDonutUpdate = useCallback(
    (scene: THREE.Scene) => {
      const counts = [kpis.analyzedAssets, inProgressCount, kpis.needsAttention];
      const names = ["analyzed", "in_progress", "needs_fix"];
      counts.forEach((cnt, i) => {
        const seg = scene.getObjectByName(`Segment_${i}`) as THREE.Mesh | undefined;
        if (seg) {
          const targetScale = hoveredDonut === names[i] ? 1.14 : cnt > 0 ? 1.0 : 0.78;
          seg.scale.x += (targetScale - seg.scale.x) * 0.12;
          seg.scale.y += (targetScale - seg.scale.y) * 0.12;
        }
      });
    },
    [kpis.analyzedAssets, inProgressCount, kpis.needsAttention, hoveredDonut]
  );

  const recentIdsKey = (dashboard?.recentAssets || [])
    .slice(0, 3)
    .map((a) => a.id)
    .join(",");

  const onGalleryReady = useCallback(
    (scene: THREE.Scene) => {
      const recent = (dashboard?.recentAssets || []).slice(0, 3);
      const texLoader = new THREE.TextureLoader();
      recent.forEach((asset, i) => {
        const screen = scene.getObjectByName(`FrameScreen_${i}`) as THREE.Mesh | undefined;
        if (screen) {
          texLoader.load(`/api/assets/${asset.id}/file?variant=thumb`, (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            screen.material = new THREE.MeshBasicMaterial({ map: tex });
          });
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recentIdsKey]
  );

  const rawSeries = dashboard?.activitySeries || [];
  const filteredSeries = rawSeries.filter((pt) => {
    if (timeRange === "all") return true;
    const d = new Date(pt.day).getTime();
    const now = Date.now();
    const days =
      timeRange === "today"
        ? 1
        : timeRange === "week"
        ? 7
        : timeRange === "month"
        ? 30
        : 365;
    return now - d <= days * 86400 * 1000;
  });

  const now = new Date();
  const viewDate = new Date(now.getFullYear(), now.getMonth() + calMonthOffset, 1);
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstWeekday = viewDate.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthName = viewDate.toLocaleString("en-US", { month: "long", year: "numeric" });

  const events = dashboard?.calendarEvents || [];
  const eventsByDay = new Map<string, typeof events>();
  for (const ev of events) {
    const list = eventsByDay.get(ev.event_date) || [];
    list.push(ev);
    eventsByDay.set(ev.event_date, list);
  }

  const freshCount = (dashboard?.trendSources || []).filter(
    (s) => s.freshness_state === "fresh"
  ).length;

  return (
    <StaggerGrid className="space-y-6">
      {/* 1. HERO: 3D AI Intelligence Core */}
      <StaggerItem>
        <div className="sm-holo-panel rounded-2xl p-5 lg:p-7 relative overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-4 relative z-10">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/15 border border-violet-400/30 text-[11px] font-medium text-cyan-300">
                <span
                  className={`w-2 h-2 rounded-full animate-pulse ${
                    coreState === "warning"
                      ? "bg-amber-400"
                      : coreState === "ready"
                      ? "bg-emerald-400"
                      : "bg-cyan-400"
                  }`}
                />
                3D AI Intelligence Core · State: {coreState.toUpperCase()}
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight bg-gradient-to-r from-white via-cyan-100 to-violet-300 bg-clip-text text-transparent">
                Creative Asset Intelligence &amp; Submission Command
              </h2>
              <p className="text-xs sm:text-sm text-[var(--sm-muted)] max-w-2xl leading-relaxed">
                Interactive 3D GLB models bound directly to live SQLite portfolio telemetry, technical verification checks, 6-agency readiness rules, and your server-side Groq inference engine.
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  onClick={() => onNavigate("upload")}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm-btn-primary cursor-pointer"
                >
                  <UploadCloud className="w-4 h-4" />
                  Launch Upload Studio
                </button>
                <button
                  onClick={() => onNavigate("trends")}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)]/60 transition cursor-pointer"
                >
                  <TrendingUp className="w-4 h-4 text-[var(--sm-cyan)]" />
                  Explore Live Trends
                </button>
                <button
                  onClick={() => onNavigate("integrations")}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-violet)]/60 transition cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5 text-[var(--sm-violet)]" />
                  Groq: {dashboard?.groq.configured ? "Ready" : "Configure"}
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 h-[230px] sm:h-[260px] relative">
              <GlbModelStage
                modelUrl="/models/dashboard/ai-intelligence-core.glb"
                className="w-full h-full"
                cameraZ={4.5}
                scale={1.15}
                onFrameUpdate={onCoreUpdate}
                fallbackLabel="AI Intelligence Core"
              />
              <div className="absolute bottom-1 right-2 text-[10px] text-[var(--sm-muted)]/75 pointer-events-none">
                3D GLB · Move pointer to orbit
              </div>
            </div>
          </div>
        </div>
      </StaggerItem>

      {/* 2. Asset Intelligence Overview (with 3D Asset Gallery) + 3. Publishing Calendar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <StaggerItem className="xl:col-span-8">
          <SpotlightCard className="p-5 space-y-5 h-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold tracking-tight">Asset Intelligence &amp; 3D Gallery</h3>
                <p className="text-xs text-[var(--sm-muted)]">
                  Real-time portfolio intake with live uploaded thumbnail textures in 3D frames
                </p>
              </div>
              <AnimatedTabs
                layoutId="dash-time-range"
                active={timeRange}
                onChange={setTimeRange}
                tabs={[
                  { id: "all", label: "All Time" },
                  { id: "year", label: "This Year" },
                  { id: "month", label: "This Month" },
                  { id: "week", label: "This Week" },
                  { id: "today", label: "Today" },
                ]}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <MetricPill label="Total Assets" value={kpis.totalAssets} accent="text-[var(--sm-cyan)]" />
              <MetricPill label="Analyzed" value={kpis.analyzedAssets} accent="text-emerald-400" />
              <MetricPill label="Needs Fix" value={kpis.needsAttention} accent="text-amber-400" />
              <MetricPill label="In Progress" value={inProgressCount} accent="text-[var(--sm-violet)]" />
              <MetricPill label="Queued Jobs" value={kpis.queuedJobs} accent="text-[var(--sm-blue)]" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-5 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] p-2">
                <GlbModelStage
                  modelUrl="/models/dashboard/asset-gallery.glb"
                  className="h-44 w-full"
                  cameraZ={3.8}
                  onSceneReady={onGalleryReady}
                  onClick={() => onNavigate("library")}
                  fallbackLabel="3D Asset Gallery"
                />
                <div className="text-[10px] text-center text-[var(--sm-muted)] pb-1">
                  3D Gallery · Click to open Asset Library
                </div>
              </div>
              <div className="md:col-span-7 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] p-4">
                {filteredSeries.length === 0 ? (
                  <div className="h-40 flex flex-col items-center justify-center text-xs text-[var(--sm-muted)] gap-2">
                    <Activity className="w-6 h-6 opacity-40" />
                    <span>No activity in this range yet.</span>
                  </div>
                ) : (
                  <MultiSeriesChart series={filteredSeries} />
                )}
              </div>
            </div>
          </SpotlightCard>
        </StaggerItem>

        <StaggerItem className="xl:col-span-4">
          <SpotlightCard className="p-5 flex flex-col justify-between space-y-3 h-full">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarIcon className="w-4 h-4 text-[var(--sm-violet)]" />
                <h3 className="text-base font-semibold tracking-tight">Publishing Calendar</h3>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setCalMonthOffset((o) => o - 1)}
                  className="p-1 rounded-lg hover:bg-[var(--sm-elevated)] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-medium min-w-[105px] text-center">{monthName}</span>
                <button
                  onClick={() => setCalMonthOffset((o) => o + 1)}
                  className="p-1 rounded-lg hover:bg-[var(--sm-elevated)] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="h-24 rounded-xl bg-[var(--sm-elevated)]/50 border border-[var(--sm-border)] overflow-hidden">
              <GlbModelStage
                modelUrl="/models/dashboard/publishing-calendar.glb"
                className="w-full h-24"
                cameraZ={3.4}
                onClick={() => onNavigate("calendar")}
                fallbackLabel="3D Calendar"
              />
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={monthName}
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.16 }}
                className="grid grid-cols-7 gap-1 text-center text-[10px] text-[var(--sm-muted)]"
              >
                {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
                  <div key={d} className="py-0.5 font-semibold">
                    {d}
                  </div>
                ))}
                {Array.from({ length: firstWeekday }).map((_, i) => (
                  <div key={`empty-${i}`} />
                ))}
                {Array.from({ length: daysInMonth }).map((_, idx) => {
                  const dayNum = idx + 1;
                  const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(
                    dayNum
                  ).padStart(2, "0")}`;
                  const dayEvents = eventsByDay.get(iso) || [];
                  const isSelected = selectedDay === iso;

                  return (
                    <button
                      key={iso}
                      onClick={() => setSelectedDay(isSelected ? null : iso)}
                      className={`relative py-1 rounded-lg text-[11px] transition cursor-pointer ${
                        isSelected
                          ? "bg-gradient-to-br from-[var(--sm-blue)] to-[var(--sm-violet)] text-white font-semibold"
                          : "hover:bg-[var(--sm-elevated)]"
                      }`}
                    >
                      {dayNum}
                      {dayEvents.length > 0 && (
                        <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[var(--sm-cyan)]" />
                      )}
                    </button>
                  );
                })}
              </motion.div>
            </AnimatePresence>

            <div className="pt-2 border-t border-[var(--sm-border)] space-y-1">
              {(selectedDay ? eventsByDay.get(selectedDay) || [] : events.slice(0, 2)).map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center justify-between text-[11px] bg-[var(--sm-elevated)] px-2.5 py-1 rounded-lg"
                >
                  <span className="truncate pr-2 font-medium">{ev.title}</span>
                  <span className="font-mono text-[var(--sm-cyan)] shrink-0">{ev.event_date}</span>
                </div>
              ))}
            </div>
          </SpotlightCard>
        </StaggerItem>
      </div>

      {/* 4. Performance Overview (3D Analytics) + 5. Asset Distribution (3D Donut) + 6. Quick Launch Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <StaggerItem className="lg:col-span-4">
          <SpotlightCard className="p-5 space-y-3 h-full">
            <h3 className="text-base font-semibold tracking-tight">Performance Overview</h3>
            <div className="h-32 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
              <GlbModelStage
                modelUrl="/models/dashboard/performance-analytics.glb"
                className="w-full h-32"
                cameraZ={3.6}
                onFrameUpdate={onPerfUpdate}
                onClick={() => onNavigate("analytics")}
                fallbackLabel="3D Analytics"
              />
            </div>
            <div className="space-y-2.5">
              <ProgressRow
                label="Assets Analyzed"
                value={kpis.analyzedAssets}
                max={Math.max(1, kpis.totalAssets)}
                color="from-[var(--sm-blue)] to-[var(--sm-cyan)]"
              />
              <ProgressRow
                label="Metadata Coverage"
                value={kpis.metadataCompletedAssets ?? 0}
                max={Math.max(1, kpis.totalAssets)}
                color="from-[var(--sm-violet)] to-fuchsia-500"
              />
              <ProgressRow
                label="Avg Marketplace Readiness"
                value={kpis.avgReadiness ?? 0}
                max={100}
                suffix="%"
                color="from-emerald-400 to-cyan-400"
              />
            </div>
          </SpotlightCard>
        </StaggerItem>

        <StaggerItem className="lg:col-span-4">
          <SpotlightCard className="p-5 space-y-3 h-full">
            <h3 className="text-base font-semibold tracking-tight">Asset Distribution</h3>
            <div className="h-32 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
              <GlbModelStage
                modelUrl="/models/dashboard/asset-distribution.glb"
                className="w-full h-32"
                cameraZ={3.6}
                onFrameUpdate={onDonutUpdate}
                fallbackLabel="3D Segmented Donut"
              />
            </div>
            <div className="space-y-1.5 text-xs pt-1">
              <LegendRow
                label="Analyzed"
                count={kpis.analyzedAssets}
                color="bg-emerald-400"
                active={hoveredDonut === "analyzed"}
                onHover={(v) => setHoveredDonut(v ? "analyzed" : null)}
              />
              <LegendRow
                label="In Progress"
                count={inProgressCount}
                color="bg-[var(--sm-blue)]"
                active={hoveredDonut === "in_progress"}
                onHover={(v) => setHoveredDonut(v ? "in_progress" : null)}
              />
              <LegendRow
                label="Needs Fix"
                count={kpis.needsAttention}
                color="bg-amber-400"
                active={hoveredDonut === "needs_fix"}
                onHover={(v) => setHoveredDonut(v ? "needs_fix" : null)}
              />
            </div>
          </SpotlightCard>
        </StaggerItem>

        <StaggerItem className="lg:col-span-4">
          <SpotlightCard className="p-5 space-y-3 h-full">
            <h3 className="text-base font-semibold tracking-tight">Quick Launch Command Hub</h3>
            <div className="h-32 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
              <GlbModelStage
                modelUrl="/models/dashboard/quick-launch-hub.glb"
                className="w-full h-32"
                cameraZ={3.6}
                fallbackLabel="3D Command Hub"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <QuickActionBtn
                icon={<UploadCloud className="w-3.5 h-3.5" />}
                label="Upload Images"
                onClick={() => onNavigate("upload")}
              />
              <QuickActionBtn
                icon={<Sparkles className="w-3.5 h-3.5" />}
                label="Inspect Asset"
                onClick={() => onNavigate("library")}
              />
              <QuickActionBtn
                icon={<FileCheck2 className="w-3.5 h-3.5" />}
                label="Metadata Studio"
                onClick={() => onNavigate("inspector")}
              />
              <QuickActionBtn
                icon={<TrendingUp className="w-3.5 h-3.5" />}
                label="Explore Trends"
                onClick={() => onNavigate("trends")}
              />
            </div>
          </SpotlightCard>
        </StaggerItem>
      </div>

      {/* 7. Marketplace Portals + 8. Upload Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <StaggerItem className="lg:col-span-6">
          <SpotlightCard className="p-5 space-y-3 h-full">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold tracking-tight flex items-center gap-2">
                <Globe className="w-4 h-4 text-[var(--sm-cyan)]" /> Marketplace Overview
              </h3>
              <button
                onClick={() => onNavigate("marketplaces")}
                className="text-xs text-[var(--sm-cyan)] hover:underline cursor-pointer"
              >
                Compare 6 Agencies →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
              <div className="sm:col-span-5 h-32 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
                <GlbModelStage
                  modelUrl="/models/dashboard/marketplace-portals.glb"
                  className="w-full h-32"
                  cameraZ={3.6}
                  onClick={() => onNavigate("marketplaces")}
                  fallbackLabel="3D Marketplace Portals"
                />
              </div>
              <div className="sm:col-span-7 space-y-1.5 text-xs">
                {(dashboard?.readinessSummary || []).length === 0 ? (
                  <p className="text-[var(--sm-muted)]">
                    Evaluates Adobe Stock, Shutterstock, Freepik, Vecteezy, iStock &amp; Dreamstime rules.
                  </p>
                ) : (
                  dashboard!.readinessSummary.slice(0, 5).map((r, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--sm-elevated)]"
                    >
                      <span>{r.marketplace_name}</span>
                      <span className="text-[11px] text-[var(--sm-cyan)]">
                        {r.status} ({r.count})
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </SpotlightCard>
        </StaggerItem>

        <StaggerItem className="lg:col-span-6">
          <SpotlightCard className="p-5 space-y-3 h-full">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold tracking-tight flex items-center gap-2">
                <UploadCloud className="w-4 h-4 text-[var(--sm-violet)]" /> Upload &amp; Worker Telemetry
              </h3>
              <button
                onClick={() => onNavigate("settings")}
                className="text-xs text-[var(--sm-cyan)] hover:underline cursor-pointer"
              >
                Job History →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
              <div className="sm:col-span-5 h-32 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
                <GlbModelStage
                  modelUrl="/models/dashboard/upload-activity.glb"
                  className="w-full h-32"
                  cameraZ={3.5}
                  onClick={() => onNavigate("upload")}
                  fallbackLabel="3D Upload Intake"
                />
              </div>
              <div className="sm:col-span-7 space-y-2 text-xs">
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-[var(--sm-elevated)]">
                  <span className="text-[var(--sm-muted)]">Groq Inference Engine</span>
                  <span className={dashboard?.groq.configured ? "text-emerald-400" : "text-amber-400"}>
                    {dashboard?.groq.configured ? "Configured" : "Key Missing"}
                  </span>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-[var(--sm-elevated)]">
                  <span className="text-[var(--sm-muted)]">External Trend Feeds</span>
                  <span className="text-[var(--sm-cyan)]">
                    {freshCount}/{(dashboard?.trendSources || []).length} fresh
                  </span>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-[var(--sm-elevated)]">
                  <span className="text-[var(--sm-muted)]">Active Background Jobs</span>
                  <span className="font-semibold">{kpis.queuedJobs}</span>
                </div>
              </div>
            </div>
          </SpotlightCard>
        </StaggerItem>
      </div>

      {/* 9. Recent Activity Timeline + 10. AI & Technical Insights (Neural Network) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <StaggerItem className="lg:col-span-7">
          <SpotlightCard className="p-5 space-y-4 h-full">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold tracking-tight">Recent Activity Timeline</h3>
              <button
                onClick={() => onNavigate("library")}
                className="text-xs text-[var(--sm-cyan)] hover:underline flex items-center gap-1 cursor-pointer"
              >
                View Library <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="h-28 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
              <GlbModelStage
                modelUrl="/models/dashboard/activity-timeline.glb"
                className="w-full h-28"
                cameraZ={3.4}
                fallbackLabel="3D Timeline"
              />
            </div>
            {!dashboard || dashboard.recentAssets.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--sm-muted)]">
                No recent uploads yet.
              </div>
            ) : (
              <div className="relative pl-5 space-y-2.5 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-px before:bg-gradient-to-b before:from-cyan-400/60 before:via-violet-500/40 before:to-transparent">
                {dashboard.recentAssets.slice(0, 4).map((a) => (
                  <motion.div
                    key={a.id}
                    whileHover={{ x: 4 }}
                    onClick={() => onInspectAsset(a.id)}
                    className="relative p-2.5 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] hover:border-[var(--sm-cyan)]/50 flex items-center justify-between gap-3 cursor-pointer transition"
                  >
                    <span className="absolute -left-[17px] top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={`/api/assets/${a.id}/file?variant=thumb`}
                        alt={a.original_filename}
                        className="w-9 h-9 rounded-lg object-cover bg-black/30 shrink-0 border border-[var(--sm-border)]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{a.original_filename}</div>
                        <div className="text-[11px] text-[var(--sm-muted)]">
                          {a.detected_mime}
                          {a.megapixels ? ` · ${a.megapixels} MP` : ""}
                        </div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--sm-surface)] border border-[var(--sm-border)] shrink-0">
                      {a.status}
                    </span>
                  </motion.div>
                ))}
              </div>
            )}
          </SpotlightCard>
        </StaggerItem>

        <StaggerItem className="lg:col-span-5">
          <SpotlightCard className="p-5 space-y-3 h-full">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold tracking-tight">AI &amp; Technical Insights</h3>
              <span className="text-[11px] text-[var(--sm-muted)] flex items-center gap-1">
                <Clock className="w-3 h-3" /> Neural diagnostics
              </span>
            </div>
            <div className="h-28 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
              <GlbModelStage
                modelUrl="/models/dashboard/ai-insights.glb"
                className="w-full h-28"
                cameraZ={3.5}
                fallbackLabel="3D Neural Network"
              />
            </div>
            {!dashboard?.topInsights || dashboard.topInsights.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--sm-muted)] space-y-2">
                <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto opacity-80" />
                <p>No active warnings or critical findings across your portfolio.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {dashboard.topInsights.slice(0, 4).map((ins, i) => (
                  <motion.div
                    key={i}
                    whileHover={{ scale: 1.01 }}
                    onClick={() => onInspectAsset(ins.asset_id)}
                    className="p-2.5 rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-violet)]/50 transition cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold flex items-center gap-1.5">
                        <AlertTriangle
                          className={`w-3.5 h-3.5 shrink-0 ${
                            ins.severity === "critical" ? "text-red-400" : "text-amber-400"
                          }`}
                        />
                        {ins.title}
                      </span>
                      <span className="text-[10px] text-[var(--sm-muted)] truncate max-w-[100px]">
                        {ins.original_filename}
                      </span>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </SpotlightCard>
        </StaggerItem>
      </div>
    </StaggerGrid>
  );
}

function MetricPill({ label, value, accent }: { label: string; value: number; accent: string }) {
  return (
    <div className="rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-3">
      <div className="text-[11px] text-[var(--sm-muted)]">{label}</div>
      <div className={`text-xl font-bold mt-0.5 tracking-tight ${accent}`}>
        <AnimatedCounter value={value} />
      </div>
    </div>
  );
}

function ProgressRow({
  label,
  value,
  max,
  color,
  suffix = "",
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  suffix?: string;
}) {
  const pct = Math.min(100, Math.max(0, Math.round((value / max) * 100)));
  return (
    <div className="space-y-1 text-xs">
      <div className="flex justify-between">
        <span className="text-[var(--sm-muted)]">{label}</span>
        <span className="font-semibold">
          <AnimatedCounter value={value} decimals={suffix === "%" ? 1 : 0} suffix={suffix} />
          {!suffix ? ` / ${max}` : ""}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-[var(--sm-elevated)] overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          className={`h-full rounded-full bg-gradient-to-r ${color}`}
        />
      </div>
    </div>
  );
}

function QuickActionBtn({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <motion.button
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.98 }}
      onClick={onClick}
      className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)]/60 hover:bg-[var(--sm-card-hover)] transition cursor-pointer"
    >
      <span className="text-[var(--sm-cyan)]">{icon}</span>
      <span className="truncate">{label}</span>
    </motion.button>
  );
}

function MultiSeriesChart({
  series,
}: {
  series: Array<{ day: string; uploaded: number; analyzed: number }>;
}) {
  const w = 480;
  const h = 150;
  const pad = 20;
  const maxVal = Math.max(1, ...series.map((s) => Math.max(s.uploaded, s.analyzed)));

  const ptsUp = series.map((s, i) => {
    const x =
      series.length === 1 ? w / 2 : pad + (i / (series.length - 1)) * (w - pad * 2);
    const y = h - pad - (s.uploaded / maxVal) * (h - pad * 2);
    return `${x},${y}`;
  });

  const ptsAn = series.map((s, i) => {
    const x =
      series.length === 1 ? w / 2 : pad + (i / (series.length - 1)) * (w - pad * 2);
    const y = h - pad - (s.analyzed / maxVal) * (h - pad * 2);
    return `${x},${y}`;
  });

  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
        <defs>
          <linearGradient id="smGradUp" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => (
          <line
            key={g}
            x1={pad}
            x2={w - pad}
            y1={h - pad - g * (h - pad * 2)}
            y2={h - pad - g * (h - pad * 2)}
            stroke="rgba(148,163,184,0.1)"
            strokeDasharray="3 3"
          />
        ))}
        {series.length > 1 ? (
          <>
            <polygon
              points={`${pad},${h - pad} ${ptsUp.join(" ")} ${w - pad},${h - pad}`}
              fill="url(#smGradUp)"
            />
            <motion.polyline
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.85, ease: "easeOut" }}
              fill="none"
              stroke="#8b5cf6"
              strokeWidth="2.5"
              strokeLinejoin="round"
              points={ptsUp.join(" ")}
            />
            <motion.polyline
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.95, ease: "easeOut" }}
              fill="none"
              stroke="#22d3ee"
              strokeWidth="2.5"
              strokeDasharray="4 3"
              strokeLinejoin="round"
              points={ptsAn.join(" ")}
            />
          </>
        ) : (
          series[0] && (
            <rect
              x={w / 2 - 18}
              y={h - pad - (series[0].uploaded / maxVal) * (h - pad * 2)}
              width={36}
              height={(series[0].uploaded / maxVal) * (h - pad * 2)}
              rx={6}
              fill="url(#smGradUp)"
              stroke="#8b5cf6"
              strokeWidth="1.5"
            />
          )
        )}
        {series.map((s, i) => {
          const x =
            series.length === 1 ? w / 2 : pad + (i / (series.length - 1)) * (w - pad * 2);
          const yUp = h - pad - (s.uploaded / maxVal) * (h - pad * 2);
          return (
            <circle key={s.day} cx={x} cy={yUp} r="4.5" fill="#22d3ee" stroke="#070b14" strokeWidth="1.5">
              <title>{`${s.day}: ${s.uploaded} uploaded, ${s.analyzed} analyzed`}</title>
            </circle>
          );
        })}
      </svg>
      <div className="flex items-center justify-between text-[11px] text-[var(--sm-muted)]">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-violet-500 inline-block" /> Uploaded
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" /> Analyzed
          </span>
        </div>
        <span>
          {series[0]?.day} → {series[series.length - 1]?.day}
        </span>
      </div>
    </div>
  );
}

function LegendRow({
  label,
  count,
  color,
  active,
  onHover,
}: {
  label: string;
  count: number;
  color: string;
  active: boolean;
  onHover: (v: boolean) => void;
}) {
  return (
    <div
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      className={`flex items-center justify-between gap-4 px-2 py-1 rounded-lg transition cursor-pointer ${
        active ? "bg-[var(--sm-elevated)]" : ""
      }`}
    >
      <span className="flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${color}`} />
        <span className="text-[var(--sm-muted)]">{label}</span>
      </span>
      <span className="font-semibold">{count}</span>
    </div>
  );
}
