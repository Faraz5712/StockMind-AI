"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  Activity,
  AlertOctagon,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  Compass,
  DollarSign,
  Download,
  FileCheck2,
  FileCode2,
  FolderKanban,
  Globe,
  Images,
  KeyRound,
  LayoutDashboard,
  Lightbulb,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
  UploadCloud,
  User,
  Wrench,
  X,
} from "lucide-react";
import { AssetInspectorPanel } from "./AssetInspectorPanel";
import { ApiIntegrationsPanel } from "./ApiIntegrationsPanel";
import { DashboardOverview, type DashboardPayload } from "./DashboardOverview";
import { AmbientBackdrop } from "./motion/MotionPrimitives";
import { VectorCraftStudio } from "./VectorCraftStudio";
import { UploadWorkflowWizard } from "./UploadWorkflowWizard";
import { WorkspaceErrorBoundary } from "./WorkspaceErrorBoundary";
import type { LiveOption2Job } from "@/lib/vectorcraft-batch";

const GlbModelStage = dynamic(
  () => import("./three/GlbModelStage").then((m) => m.GlbModelStage),
  { ssr: false }
);
import {
  KeywordExplorerPanel,
  OpportunitiesAndIdeasPanel,
  TrendCalendarPanel,
  TrendIntelligencePanel,
} from "./ResearchPanels";
import {
  AccountSecurityPanel,
  EarningsTrackerPanel,
  HelpCenterPanel,
  PortfolioAnalyticsPanel,
  RejectionAnalyzerPanel,
  VectorLabPanel,
} from "./CreatorOpsPanels";
import type { AssetRecord, PlannerItem } from "@/lib/types";
import type { MarketplaceProfile } from "@/lib/marketplaces/profiles";

type NavSection =
  | "dashboard"
  | "upload"
  | "library"
  | "inspector"
  | "vectorcraft_studio"
  | "vector_lab"
  | "trends"
  | "marketplaces"
  | "keywords"
  | "opportunities"
  | "ideas"
  | "calendar"
  | "planner"
  | "analytics"
  | "rejections"
  | "earnings"
  | "exports"
  | "integrations"
  | "account"
  | "settings"
  | "help";

const GUIDED_TOUR_STEPS: Array<{
  section: NavSection;
  title: string;
  description: string;
}> = [
  {
    section: "dashboard",
    title: "Main Workspace · Overview",
    description:
      "Start here for portfolio health, recent work, and quick actions. The first three sidebar options are the fastest path into the core workflow.",
  },
  {
    section: "upload",
    title: "Upload Studio",
    description:
      "Add artwork, review validation, and follow analysis progress from the upload queue.",
  },
  {
    section: "library",
    title: "Asset Library",
    description:
      "Find, filter, inspect, and prepare your saved assets for marketplace submission.",
  },
  {
    section: "inspector",
    title: "AI Inspector & Studio",
    description:
      "Review artwork with AI and create metadata for your selected asset.",
  },
  {
    section: "vectorcraft_studio",
    title: "VectorCraft Studio",
    description:
      "Create and refine vector artwork, then prepare vector files for your workflow.",
  },
  {
    section: "vector_lab",
    title: "Vector Intelligence Lab",
    description:
      "Use the dedicated lab for deeper vector-file inspection and analysis.",
  },
  {
    section: "trends",
    title: "Research & Creator Operations",
    description:
      "The Research group brings together trends, keywords, ideas, and opportunities. Creator Operations includes planning, analytics, earnings, and exports.",
  },
  {
    section: "integrations",
    title: "Integrations & Security",
    description:
      "Manage Groq API settings here; use Account & Security for sign-in and session controls. Saved keys can be backed up as an encrypted file.",
  },
];

interface DashboardData {
  kpis: {
    totalAssets: number;
    analyzedAssets: number;
    needsAttention: number;
    queuedJobs: number;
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
  groq: {
    configured: boolean;
    visionModel: string;
    textModel: string;
  };
}

interface RuntimeIssue {
  message: string;
  section: NavSection;
  occurredAt: string;
}

interface RuntimeRepairResult {
  diagnosis: string;
  likelyCause: string;
  recoveryAction: "reload_app" | "none";
  steps: string[];
  modelId: string;
}

export function StockMindWorkspace() {
  const [darkMode, setDarkMode] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [animationsOff, setAnimationsOff] = useState(false);
  const [animationsLoaded, setAnimationsLoaded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [section, setSection] = useState<NavSection>("dashboard");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [profiles, setProfiles] = useState<MarketplaceProfile[]>([]);
  const [plannerItems, setPlannerItems] = useState<PlannerItem[]>([]);

  // Upload state
  const [dragActive, setDragActive] = useState(false);
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<
    Array<{
      queueId: string;
      file: File;
      filename: string;
      sizeBytes: number;
      status: "queued" | "uploading" | "completed" | "failed";
      assetId?: string;
      error?: string;
      warnings?: string[];
    }>
  >([]);
  const [jobFilter, setJobFilter] = useState<"all" | "completed" | "failed" | "queued">("all");

  // Planner quick-add
  const [newPlannerTitle, setNewPlannerTitle] = useState("");
  const [newPlannerDue, setNewPlannerDue] = useState("");
  const [newPlannerTags, setNewPlannerTags] = useState("");
  const [draggedPlannerId, setDraggedPlannerId] = useState<string | null>(null);
  // Groq test state
  const [groqTestResult, setGroqTestResult] = useState<string | null>(null);
  const [runtimeIssues, setRuntimeIssues] = useState<RuntimeIssue[]>([]);
  const [selfRepairOpen, setSelfRepairOpen] = useState(false);
  const [selfRepairText, setSelfRepairText] = useState("");
  const [selfRepairLoading, setSelfRepairLoading] = useState(false);
  const [selfRepairError, setSelfRepairError] = useState<string | null>(null);
  const [selfRepairResult, setSelfRepairResult] = useState<RuntimeRepairResult | null>(null);
  const [autoHealNotice, setAutoHealNotice] = useState<string | null>(null);
  const lastAutoHealAtRef = useRef<number>(0);
  // Asset Library view, sort & bulk selection
  const [libraryView, setLibraryView] = useState<"grid" | "list">("grid");
  const [librarySort, setLibrarySort] = useState<"newest" | "oldest" | "mp_desc" | "name_asc">("newest");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMarketplace, setBulkMarketplace] = useState("adobe_stock");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [failedMetaIds, setFailedMetaIds] = useState<string[]>([]);
  const [liveVectorCraftJob, setLiveVectorCraftJob] = useState<LiveOption2Job | null>(null);
  const [exportPreview, setExportPreview] = useState<{ title: string; content: string } | null>(
    null
  );
  const [bundleMarketplaces, setBundleMarketplaces] = useState<string[]>([
    "adobe_stock",
    "shutterstock",
    "freepik",
    "vecteezy",
    "getty_images",
    "pond5",
  ]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    const savedPreference = window.localStorage.getItem("stockmind.animationsOff");
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const off = savedPreference === null ? prefersReducedMotion : savedPreference === "true";
    setAnimationsOff(off);
    document.documentElement.classList.toggle("animations-off", off);
    document.documentElement.classList.toggle("animations-on", !off);
    setAnimationsLoaded(true);
    setMounted(true);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("animations-off", animationsOff);
    document.documentElement.classList.toggle("animations-on", animationsLoaded && !animationsOff);
    if (animationsLoaded) {
      window.localStorage.setItem("stockmind.animationsOff", String(animationsOff));
    }
  }, [animationsOff, animationsLoaded]);

  useEffect(() => {
    if (!mounted) return;
    if (window.localStorage.getItem("stockmind.guidedTourCompleted.v1") !== "true") {
      setSection("dashboard");
      setTourStepIndex(0);
      setTourOpen(true);
    }
  }, [mounted]);

  const runAutoHeal = useCallback(async (reason?: string, quiet = false) => {
    const now = Date.now();
    if (!quiet && now - lastAutoHealAtRef.current < 4000) return;
    lastAutoHealAtRef.current = now;

    if (reason && /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(reason)) {
      const lastReload = Number(window.sessionStorage.getItem("stockmind.autoReloadAt") || "0");
      if (now - lastReload > 15_000) {
        window.sessionStorage.setItem("stockmind.autoReloadAt", String(now));
        window.location.reload();
        return;
      }
    }

    if (reason && /WebGL|THREE|context lost|GL_INVALID/i.test(reason)) {
      setAnimationsOff(true);
      document.documentElement.classList.add("animations-off");
      document.documentElement.classList.remove("animations-on");
      window.localStorage.setItem("stockmind.animationsOff", "true");
    }

    try {
      const res = await fetch("/api/diagnostics/self-repair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "auto_heal", reason: reason?.slice(0, 500) }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          staleJobsRecovered?: number;
          actionsApplied?: string[];
        };
        if (!quiet || (data.staleJobsRecovered || 0) > 0) {
          const summary =
            (data.staleJobsRecovered || 0) > 0
              ? `Auto-fixed: recovered ${data.staleJobsRecovered} stalled job(s) & refreshed workspace.`
              : "Auto-fixed: verified runtime state & refreshed workspace.";
          setAutoHealNotice(summary);
          window.setTimeout(() => {
            setAutoHealNotice((prev) => (prev === summary ? null : prev));
          }, 6000);
        }
      }
    } catch {
      // ignore if offline/unauthenticated
    }
  }, []);

  useEffect(() => {
    const recordIssue = (message: string) => {
      const cleanMessage = message.trim().slice(0, 1200);
      if (!cleanMessage) return;
      setRuntimeIssues((current) =>
        [{ message: cleanMessage, section, occurredAt: new Date().toISOString() }, ...current].slice(0, 5)
      );
      void runAutoHeal(cleanMessage);
    };
    const onError = (event: ErrorEvent) => {
      recordIssue(event.message || event.error?.message || "Unknown browser runtime error.");
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      recordIssue(
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : typeof reason === "string"
            ? reason
            : "Unhandled promise rejection."
      );
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, [section, runAutoHeal]);

  function toggleAnimations() {
    setAnimationsOff((off) => {
      const next = !off;
      document.documentElement.classList.toggle("animations-off", next);
      document.documentElement.classList.toggle("animations-on", !next);
      window.localStorage.setItem("stockmind.animationsOff", String(next));
      return next;
    });
  }

  const refreshAll = useCallback(async () => {
    const [dashRes, assetsRes, mpRes, planRes] = await Promise.all([
      fetch("/api/dashboard"),
      fetch(
        `/api/assets?q=${encodeURIComponent(searchQuery)}&kind=${kindFilter}&status=${statusFilter}`
      ),
      fetch("/api/marketplaces"),
      fetch("/api/planner"),
    ]);

    if (dashRes.ok) setDashboard(await dashRes.json());
    if (assetsRes.ok) {
      const data = (await assetsRes.json()) as { items: AssetRecord[] };
      setAssets(data.items);
    }
    if (mpRes.ok) {
      const data = (await mpRes.json()) as { profiles: MarketplaceProfile[] };
      setProfiles(data.profiles);
    }
    if (planRes.ok) {
      const data = (await planRes.json()) as { items: PlannerItem[] };
      setPlannerItems(data.items);
    }
  }, [searchQuery, kindFilter, statusFilter]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (mounted) {
      void runAutoHeal(undefined, true);
    }
  }, [mounted, runAutoHeal]);

  async function uploadSingleQueueItem(item: { queueId: string; file: File }) {
    setUploadQueue((q) =>
      q.map((x) => (x.queueId === item.queueId ? { ...x, status: "uploading", error: undefined } : x))
    );
    const form = new FormData();
    form.append("files", item.file);
    form.append("autoAnalyze", autoAnalyze ? "true" : "false");

    try {
      const res = await fetch("/api/assets", { method: "POST", body: form });
      const data = (await res.json()) as {
        results?: Array<{
          filename: string;
          ok: boolean;
          assetId?: string;
          error?: string;
          warnings?: string[];
        }>;
        error?: string;
      };
      const first = data.results?.[0];
      if (first?.ok && first.assetId) {
        setUploadQueue((q) =>
          q.map((x) =>
            x.queueId === item.queueId
              ? { ...x, status: "completed", assetId: first.assetId, warnings: first.warnings }
              : x
          )
        );
        setSelectedAssetId(first.assetId);
      } else {
        setUploadQueue((q) =>
          q.map((x) =>
            x.queueId === item.queueId
              ? { ...x, status: "failed", error: first?.error || data.error || "Upload failed" }
              : x
          )
        );
      }
    } catch {
      setUploadQueue((q) =>
        q.map((x) =>
          x.queueId === item.queueId ? { ...x, status: "failed", error: "Network error" } : x
        )
      );
    }
  }

  async function handleFilesUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const newItems = Array.from(fileList).map((file) => ({
      queueId: crypto.randomUUID(),
      file,
      filename: file.name,
      sizeBytes: file.size,
      status: "queued" as const,
    }));
    setUploadQueue((q) => [...newItems, ...q]);
    setUploading(true);
    try {
      for (const item of newItems) {
        await uploadSingleQueueItem(item);
      }
      await refreshAll();
    } finally {
      setUploading(false);
    }
  }

  async function handleAddPlannerItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newPlannerTitle.trim()) return;
    const tags = newPlannerTags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    await fetch("/api/planner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newPlannerTitle.trim(),
        columnStatus: "Idea",
        dueDate: newPlannerDue || null,
        tags,
      }),
    });
    setNewPlannerTitle("");
    setNewPlannerDue("");
    setNewPlannerTags("");
    await refreshAll();
  }

  async function handleMovePlannerItem(id: string, columnStatus: string) {
    await fetch("/api/planner", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, columnStatus }),
    });
    await refreshAll();
  }

  async function handleTestGroq() {
    setGroqTestResult("Testing server-side Groq connection...");
    const res = await fetch("/api/exports", { method: "POST" });
    const data = (await res.json()) as { ok: boolean; message: string };
    setGroqTestResult(data.message);
  }

  async function diagnoseRuntimeIssue() {
    const message = selfRepairText.trim() || runtimeIssues[0]?.message || "";
    if (!message) {
      setSelfRepairError("Describe the issue or select a captured runtime error first.");
      return;
    }

    setSelfRepairLoading(true);
    setSelfRepairError(null);
    setSelfRepairResult(null);
    try {
      const response = await fetch("/api/diagnostics/self-repair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, section }),
      });
      const data = (await response.json()) as RuntimeRepairResult & { error?: string };
      if (!response.ok) {
        throw new Error(data.error || "Could not diagnose the issue.");
      }
      setSelfRepairResult(data);
    } catch (err) {
      setSelfRepairError(err instanceof Error ? err.message : "Could not diagnose the issue.");
    } finally {
      setSelfRepairLoading(false);
    }
  }

  function openInspector(id: string) {
    setSelectedAssetId(id);
    setSection("inspector");
  }

  function toggleSelectAsset(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function runSequentialMetadataBatch(targetIds: string[]) {
    if (targetIds.length === 0) return;
    setBulkBusy(true);
    setFailedMetaIds([]);
    let ok = 0;
    const failed: string[] = [];

    for (let i = 0; i < targetIds.length; i++) {
      setBulkMsg(`Generating SEO metadata (${i + 1}/${targetIds.length})…`);
      try {
        const res = await fetch(`/api/assets/${targetIds[i]}/metadata`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "generate", marketplaceId: bulkMarketplace, language: "en" }),
        });
        if (res.ok) ok += 1;
        else failed.push(targetIds[i]);
      } catch {
        failed.push(targetIds[i]);
      }
    }

    setFailedMetaIds(failed);
    setBulkMsg(
      `Metadata batch complete (${bulkMarketplace}): ${ok} succeeded, ${failed.length} failed.`
    );
    setBulkBusy(false);
    await refreshAll();
  }

  async function handleBulkAction(action: "analyze" | "generate_metadata" | "delete") {
    if (selectedIds.length === 0) return;
    if (action === "delete" && !confirm(`Delete ${selectedIds.length} selected asset(s) permanently?`)) {
      return;
    }
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      const res = await fetch("/api/assets/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, assetIds: selectedIds, marketplaceId: bulkMarketplace }),
      });
      const data = (await res.json()) as { succeeded?: number; failed?: number; error?: string };
      if (res.ok) {
        setBulkMsg(`Bulk ${action}: ${data.succeeded} succeeded, ${data.failed} failed.`);
        setSelectedIds([]);
        await refreshAll();
      } else {
        setBulkMsg(data.error || "Bulk action failed.");
      }
    } finally {
      setBulkBusy(false);
    }
  }

  const navGroups: Array<{
    group: string;
    items: Array<{ id: NavSection; label: string; icon: React.ReactNode }>;
  }> = [
    {
      group: "Main Workspace",
      items: [
        { id: "dashboard", label: "Overview", icon: <LayoutDashboard className="w-4 h-4" /> },
        { id: "upload", label: "Upload Studio", icon: <UploadCloud className="w-4 h-4" /> },
        { id: "library", label: "Asset Library", icon: <Images className="w-4 h-4" /> },
        { id: "inspector", label: "AI Inspector & Studio", icon: <Sparkles className="w-4 h-4" /> },
        { id: "vectorcraft_studio", label: "VectorCraft Studio", icon: <PenTool className="w-4 h-4" /> },
        { id: "vector_lab", label: "Vector Intelligence Lab", icon: <FileCode2 className="w-4 h-4" /> },
      ],
    },
    {
      group: "Research",
      items: [
        { id: "trends", label: "Trend Intelligence", icon: <TrendingUp className="w-4 h-4" /> },
        { id: "marketplaces", label: "Marketplace Explorer", icon: <Globe className="w-4 h-4" /> },
        { id: "keywords", label: "Keyword Explorer", icon: <Search className="w-4 h-4" /> },
        { id: "opportunities", label: "Opportunity Finder", icon: <Compass className="w-4 h-4" /> },
        { id: "ideas", label: "Daily Content Ideas", icon: <Lightbulb className="w-4 h-4" /> },
        { id: "calendar", label: "Trend Calendar", icon: <Calendar className="w-4 h-4" /> },
      ],
    },
    {
      group: "Creator Operations",
      items: [
        { id: "planner", label: "Upload Planner", icon: <FolderKanban className="w-4 h-4" /> },
        { id: "analytics", label: "Portfolio Analytics", icon: <BarChart3 className="w-4 h-4" /> },
        { id: "rejections", label: "Rejection Analyzer", icon: <AlertOctagon className="w-4 h-4" /> },
        { id: "earnings", label: "Earnings Tracker", icon: <DollarSign className="w-4 h-4" /> },
        { id: "exports", label: "Export Center", icon: <Download className="w-4 h-4" /> },
      ],
    },
    {
      group: "Administration",
      items: [
        { id: "integrations", label: "API & Integrations", icon: <KeyRound className="w-4 h-4" /> },
        { id: "account", label: "Account & Security", icon: <Lock className="w-4 h-4" /> },
        { id: "settings", label: "Job History & System", icon: <Settings className="w-4 h-4" /> },
        { id: "help", label: "Help & Learning Center", icon: <BookOpen className="w-4 h-4" /> },
      ],
    },
  ];
  const navItems = navGroups.flatMap((g) => g.items);
  const activeTourStep = GUIDED_TOUR_STEPS[tourStepIndex];

  const startGuidedTour = () => {
    setSection(GUIDED_TOUR_STEPS[0].section);
    setTourStepIndex(0);
    setSidebarOpen(false);
    setTourOpen(true);
  };

  const finishGuidedTour = () => {
    window.localStorage.setItem("stockmind.guidedTourCompleted.v1", "true");
    setTourOpen(false);
  };

  const navigateTour = (nextIndex: number) => {
    const nextStep = GUIDED_TOUR_STEPS[nextIndex];
    if (!nextStep) return;
    setTourStepIndex(nextIndex);
    setSection(nextStep.section);
    setSidebarOpen(false);
  };

  if (!mounted) {
    return (
      <div
        suppressHydrationWarning
        className="min-h-screen flex items-center justify-center bg-[var(--sm-bg)] text-[var(--sm-muted)] text-xs"
      >
        Loading StockMind AI…
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion={animationsOff ? "always" : "never"}>
    <div className="min-h-screen flex bg-[var(--sm-bg)] text-[var(--sm-text)] relative">
      <AmbientBackdrop />
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 bg-[var(--sm-surface)] border-r border-[var(--sm-border)] flex flex-col transition-all duration-200 lg:translate-x-0 ${
          sidebarCollapsed ? "lg:w-16" : "w-64"
        } ${sidebarOpen ? "translate-x-0 w-64" : "-translate-x-full"}`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[var(--sm-border)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[var(--sm-blue)] via-[var(--sm-violet)] to-[var(--sm-cyan)] flex items-center justify-center text-white font-bold text-xs shadow-lg shadow-violet-500/20 shrink-0">
              SM
            </div>
            {!sidebarCollapsed && (
              <div className="truncate">
                <div className="font-semibold tracking-tight text-sm leading-tight">StockMind AI</div>
                <div className="text-[10px] text-[var(--sm-muted)]">Vector + AI Analysis</div>
              </div>
            )}
          </div>
          <button
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-[var(--sm-muted)] hover:text-[var(--sm-text)] hover:bg-[var(--sm-elevated)] cursor-pointer"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 rounded hover:bg-[var(--sm-elevated)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-4 overflow-y-auto">
          {navGroups.map((group) => {
            const isMainGroup = group.group === "Main Workspace";
            return (
            <div
              key={group.group}
              className={`space-y-1 ${
                isMainGroup
                  ? "rounded-xl border border-cyan-400/20 bg-cyan-500/[0.04] p-2"
                  : ""
              }`}
            >
              {!sidebarCollapsed && (
                <div className={`px-2.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider ${
                  isMainGroup ? "text-cyan-300" : "text-[var(--sm-muted)]/70"
                }`}>
                  <span>{group.group}</span>
                  {isMainGroup && (
                    <span className="rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[8px] tracking-wide text-cyan-200">
                      START HERE
                    </span>
                  )}
                </div>
              )}
              {group.items.map((item, index) => {
                const isPriority = isMainGroup && index < 3;
                const isVectorCraft = item.id === "vectorcraft_studio";
                const isTourTarget = tourOpen && activeTourStep?.section === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setSection(item.id);
                      setSidebarOpen(false);
                    }}
                    title={item.label}
                    aria-current={section === item.id ? "page" : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition cursor-pointer ${
                      isPriority || isVectorCraft ? "font-semibold" : "font-medium"
                    } ${sidebarCollapsed ? "justify-center px-0" : ""} ${
                      section === item.id
                        ? isVectorCraft
                          ? "bg-gradient-to-r from-cyan-500/25 via-blue-500/20 to-violet-500/25 text-cyan-100 border border-cyan-300/50 shadow-lg shadow-cyan-500/10"
                          : "bg-gradient-to-r from-[var(--sm-blue)]/20 to-[var(--sm-violet)]/20 text-[var(--sm-cyan)] border border-[var(--sm-violet)]/40 shadow-sm"
                        : isVectorCraft
                        ? "border border-violet-400/25 bg-gradient-to-r from-violet-500/10 to-cyan-500/10 text-cyan-100 hover:border-cyan-300/50 hover:from-violet-500/15 hover:to-cyan-500/15"
                        : isPriority
                        ? "border border-cyan-400/10 bg-cyan-400/[0.03] text-[var(--sm-text)] hover:bg-cyan-400/[0.08]"
                        : "text-[var(--sm-muted)] hover:bg-[var(--sm-elevated)] hover:text-[var(--sm-text)]"
                    } ${isTourTarget ? "ring-2 ring-cyan-300/70" : ""}`}
                  >
                    <span
                      className={`shrink-0 ${
                        isPriority || isVectorCraft ? "text-cyan-300" : ""
                      }`}
                    >
                      {item.icon}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    )}
                    {!sidebarCollapsed && isVectorCraft && (
                      <span className="shrink-0 rounded-full bg-cyan-300/15 px-1.5 py-0.5 text-[8px] font-semibold tracking-wide text-cyan-200">
                        FEATURED
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={startGuidedTour}
          title="Replay the quick tour"
          aria-label="Replay the quick tour"
          className={`mx-2.5 mb-2 inline-flex items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/15 cursor-pointer ${
            sidebarCollapsed ? "justify-center px-0" : ""
          }`}
        >
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          {!sidebarCollapsed && "Replay Quick Tour"}
        </button>

        {!sidebarCollapsed && (
          <div className="p-3 border-t border-[var(--sm-border)] text-[11px] text-[var(--sm-muted)] space-y-1">
            <div className="flex items-center justify-between">
              <span>Groq Engine</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                  dashboard?.groq.configured
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-amber-500/15 text-amber-400"
                }`}
              >
                {dashboard?.groq.configured ? "Configured" : "Key Missing"}
              </span>
            </div>
            <div className="truncate opacity-75">
              {dashboard?.groq.visionModel || "llama-4-scout"}
            </div>
          </div>
        )}
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="h-14 px-4 lg:px-6 bg-[var(--sm-surface)]/85 backdrop-blur-md border-b border-[var(--sm-border)] flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-lg hover:bg-[var(--sm-elevated)]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[10px] text-[var(--sm-muted)] hidden sm:block">
                StockMind AI / {navGroups.find((g) => g.items.some((i) => i.id === section))?.group}
              </div>
              <h1 className="text-sm font-semibold truncate">
                {navItems.find((n) => n.id === section)?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 relative">
            <div className="hidden 2xl:flex items-center relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 text-[var(--sm-muted)]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setSection("library");
                }}
                placeholder="Search assets..."
                className="pl-8 pr-3 py-1.5 w-44 lg:w-60 rounded-xl text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] focus:outline-none focus:border-[var(--sm-violet)]"
              />
            </div>

            <button
              onClick={() => setNotificationsOpen((o) => !o)}
              className="relative p-2 rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-violet)] transition cursor-pointer"
              title="Notifications & Recent Jobs"
            >
              <Bell className="w-4 h-4" />
              {(dashboard?.recentJobs || []).some((j) => j.status === "failed") && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-400" />
              )}
            </button>

            {notificationsOpen && (
              <div className="absolute right-0 top-12 w-80 sm-card p-3 space-y-2 z-50 sm-animate-in">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Recent Job Notifications</span>
                  <button
                    onClick={() => {
                      setNotificationsOpen(false);
                      setSection("settings");
                    }}
                    className="text-[11px] text-[var(--sm-cyan)] hover:underline cursor-pointer"
                  >
                    View all
                  </button>
                </div>
                {(dashboard?.recentJobs || []).slice(0, 4).map((j) => (
                  <div key={j.id} className="text-[11px] p-2 rounded-lg bg-[var(--sm-elevated)]">
                    <div className="font-medium truncate">{j.message}</div>
                    <div className="text-[var(--sm-muted)]">
                      {j.job_type} · {j.status}
                    </div>
                  </div>
                ))}
                {(dashboard?.recentJobs || []).length === 0 && (
                  <div className="text-xs text-[var(--sm-muted)] py-2">No recent notifications.</div>
                )}
              </div>
            )}

            <button
              onClick={() => setSection("upload")}
              className="hidden items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs sm-btn-primary cursor-pointer sm:inline-flex"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Upload Asset</span>
            </button>

            <a
              href="https://farazmeta.onrender.com/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open MetaStock Advance for advanced metadata generation"
              title="MetaStock Advance · Advanced metadata generation"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-cyan-200/50 bg-gradient-to-r from-cyan-500 via-blue-500 to-violet-600 px-2.5 py-2 text-[10px] font-semibold text-white shadow-[0_0_22px_rgba(34,211,238,0.28)] transition hover:-translate-y-0.5 hover:shadow-[0_0_28px_rgba(139,92,246,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sm-bg)] sm:text-xs"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">MetaStock</span>
              <span className="hidden sm:inline">MetaStock Advance</span>
              <ArrowUpRight className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            </a>

            <button
              onClick={() => {
                setSelfRepairText(runtimeIssues[0]?.message || "");
                setSelfRepairError(null);
                setSelfRepairResult(null);
                setSelfRepairOpen(true);
              }}
              aria-label="Open runtime self-repair"
              title="Diagnose a runtime issue safely with Groq"
              className="relative hidden cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs transition hover:border-[var(--sm-cyan)] md:inline-flex"
            >
              <Wrench className="w-4 h-4" />
              <span className="hidden lg:inline">Self-Repair</span>
              {runtimeIssues.length > 0 && (
                <span className="absolute -right-1 -top-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] leading-4">
                  {runtimeIssues.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setSection("integrations")}
              aria-label="API keys and integrations"
              title="API Keys & Integrations"
              className="hidden cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs transition hover:border-[var(--sm-cyan)] xl:inline-flex"
            >
              <KeyRound className="w-4 h-4" />
              <span className="hidden lg:inline">API Keys</span>
            </button>

            <button
              onClick={() => setSection("settings")}
              aria-label="Settings"
              title="Settings"
              className="hidden cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs transition hover:border-[var(--sm-violet)] xl:inline-flex"
            >
              <Settings className="w-4 h-4" />
              <span className="hidden lg:inline">Settings</span>
            </button>

            <button
              onClick={() => setSection("account")}
              className="hidden rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] p-2 transition hover:border-[var(--sm-violet)] cursor-pointer sm:inline-flex"
              title="Account & Security"
            >
              <User className="w-4 h-4" />
            </button>

            <button
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] transition cursor-pointer"
              title="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              onClick={toggleAnimations}
              aria-pressed={animationsOff}
              aria-label={animationsOff ? "Turn animations and 3D on" : "Turn animations and 3D off"}
              className="hidden items-center gap-1.5 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-2.5 py-2 text-xs transition hover:border-[var(--sm-violet)] cursor-pointer sm:inline-flex"
              title={animationsOff ? "Turn animations and 3D on" : "Turn animations and 3D off"}
            >
              <Sparkles className="w-4 h-4" />
              <span className="hidden xl:inline">{animationsOff ? "Motion off" : "Motion on"}</span>
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto space-y-6 relative z-10">
          {autoHealNotice && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
              <span>{autoHealNotice}</span>
              <button
                type="button"
                onClick={() => setAutoHealNotice(null)}
                className="text-[11px] opacity-80 hover:opacity-100 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
          <WorkspaceErrorBoundary
            sectionKey={section}
            onAutoHeal={(msg) => {
              setRuntimeIssues((current) =>
                [{ message: msg.slice(0, 1200), section, occurredAt: new Date().toISOString() }, ...current].slice(0, 5)
              );
              void runAutoHeal(msg);
            }}
            onResetToOverview={() => setSection("dashboard")}
          >
          <AnimatePresence mode="wait">
            <motion.div
              key={section}
              initial={animationsOff ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={animationsOff ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: animationsOff ? 0 : 0.18 }}
              className="space-y-6"
            >
          {section === "dashboard" && (
            <DashboardOverview
              dashboard={dashboard}
              onNavigate={(sec) => setSection(sec as NavSection)}
              onInspectAsset={openInspector}
            />
          )}

          {section === "upload" && (
            <UploadWorkflowWizard
              profiles={profiles}
              groqConfigured={Boolean(dashboard?.groq.configured)}
              onCompleteRefresh={refreshAll}
              onOpenInspector={openInspector}
              onNavigate={(sec) => setSection(sec as NavSection)}
              onLaunchLiveVectorCraft={(job) => {
                setLiveVectorCraftJob(job);
                setSection("vectorcraft_studio");
              }}
            />
          )}

          {section === "library" && (
            <div className="space-y-4">
              <div className="sm-holo-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-28 h-20 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)] shrink-0">
                    <GlbModelStage
                      modelUrl="/models/dashboard/asset-gallery.glb"
                      className="w-full h-20"
                      cameraZ={3.6}
                      fallbackLabel="3D Gallery"
                    />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold">3D Asset Library Vault</h2>
                    <p className="text-xs text-[var(--sm-muted)]">
                      {assets.length} total asset(s) · Private encrypted storage, bulk AI inspection, and multi-marketplace readiness.
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-[var(--sm-muted)]" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search filename or MIME..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                  />
                </div>
                <select
                  value={kindFilter}
                  onChange={(e) => setKindFilter(e.target.value)}
                  className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                >
                  <option value="all">All Types</option>
                  <option value="raster">Raster</option>
                  <option value="vector">Vector</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                >
                  <option value="all">All Statuses</option>
                  <option value="analyzed">Analyzed</option>
                  <option value="needs_fix">Needs Fix</option>
                  <option value="uploaded">Uploaded</option>
                </select>
                <select
                  value={librarySort}
                  onChange={(e) =>
                    setLibrarySort(e.target.value as "newest" | "oldest" | "mp_desc" | "name_asc")
                  }
                  className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="oldest">Sort: Oldest</option>
                  <option value="mp_desc">Sort: Highest MP</option>
                  <option value="name_asc">Sort: Filename A–Z</option>
                </select>
                <div className="flex rounded-lg overflow-hidden border border-[var(--sm-border)]">
                  <button
                    type="button"
                    onClick={() => setLibraryView("grid")}
                    className={`px-2.5 py-2 text-xs cursor-pointer ${
                      libraryView === "grid"
                        ? "bg-[var(--sm-cyan)] text-slate-950 font-medium"
                        : "bg-[var(--sm-surface)]"
                    }`}
                  >
                    Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibraryView("list")}
                    className={`px-2.5 py-2 text-xs cursor-pointer ${
                      libraryView === "list"
                        ? "bg-[var(--sm-cyan)] text-slate-950 font-medium"
                        : "bg-[var(--sm-surface)]"
                    }`}
                  >
                    List
                  </button>
                </div>
                {assets.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void runSequentialMetadataBatch(assets.map((a) => a.id))}
                      disabled={bulkBusy}
                      className="px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-violet)] text-white cursor-pointer disabled:opacity-50"
                    >
                      Generate Metadata for All ({assets.length})
                    </button>
                    {failedMetaIds.length > 0 && !bulkBusy && (
                      <button
                        type="button"
                        onClick={() => void runSequentialMetadataBatch(failedMetaIds)}
                        className="px-3 py-2 rounded-lg text-xs font-medium bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                      >
                        Retry Failed ({failedMetaIds.length})
                      </button>
                    )}
                    <button
                      onClick={() =>
                        setSelectedIds(
                          selectedIds.length === assets.length ? [] : assets.map((a) => a.id)
                        )
                      }
                      className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] cursor-pointer"
                    >
                      {selectedIds.length === assets.length ? "Clear Selection" : "Select All"}
                    </button>
                  </>
                )}
              </div>

              {selectedIds.length > 0 && (
                <div className="rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-cyan)]/40 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="font-medium">{selectedIds.length} asset(s) selected</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={bulkMarketplace}
                      onChange={(e) => setBulkMarketplace(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--sm-surface)] border border-[var(--sm-border)] text-xs"
                    >
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => handleBulkAction("analyze")}
                      disabled={bulkBusy}
                      className="px-3 py-1.5 rounded-lg bg-[var(--sm-surface)] border border-[var(--sm-border)] cursor-pointer disabled:opacity-50"
                    >
                      Bulk Re-analyze
                    </button>
                    <button
                      onClick={() => handleBulkAction("generate_metadata")}
                      disabled={bulkBusy}
                      className="px-3 py-1.5 rounded-lg bg-[var(--sm-violet)] text-white cursor-pointer disabled:opacity-50"
                    >
                      Bulk Generate Metadata
                    </button>
                    <button
                      onClick={() => handleBulkAction("delete")}
                      disabled={bulkBusy}
                      className="px-3 py-1.5 rounded-lg bg-red-500/15 text-red-400 border border-red-500/30 cursor-pointer disabled:opacity-50"
                    >
                      Bulk Delete
                    </button>
                  </div>
                </div>
              )}

              {bulkMsg && (
                <div className="rounded-lg bg-[var(--sm-surface)] border border-[var(--sm-border)] p-2.5 text-xs text-[var(--sm-cyan)]">
                  {bulkMsg}
                </div>
              )}

              {assets.length === 0 ? (
                <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-12 text-center text-xs text-[var(--sm-muted)]">
                  No matching assets found.
                </div>
              ) : (() => {
                const sorted = [...assets].sort((a, b) => {
                  if (librarySort === "oldest") return a.createdAt.localeCompare(b.createdAt);
                  if (librarySort === "mp_desc") return (b.megapixels || 0) - (a.megapixels || 0);
                  if (librarySort === "name_asc") return a.originalFilename.localeCompare(b.originalFilename);
                  return b.createdAt.localeCompare(a.createdAt);
                });

                if (libraryView === "list") {
                  return (
                    <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[var(--sm-border)] text-[var(--sm-muted)]">
                            <th className="p-3 w-8"></th>
                            <th className="p-3">Asset</th>
                            <th className="p-3">Format</th>
                            <th className="p-3">Dimensions</th>
                            <th className="p-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sm-border)]">
                          {sorted.map((a) => {
                            const isChecked = selectedIds.includes(a.id);
                            return (
                              <tr key={a.id} className="hover:bg-[var(--sm-elevated)]/50">
                                <td className="p-3">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectAsset(a.id)}
                                    className="w-4 h-4 accent-cyan-400 cursor-pointer"
                                  />
                                </td>
                                <td
                                  onClick={() => openInspector(a.id)}
                                  className="p-3 font-medium cursor-pointer flex items-center gap-2.5"
                                >
                                  <img
                                    src={`/api/assets/${a.id}/file?variant=thumb`}
                                    alt={a.originalFilename}
                                    className="w-8 h-8 rounded object-cover bg-black/30"
                                  />
                                  <span className="truncate max-w-[240px]">{a.originalFilename}</span>
                                </td>
                                <td className="p-3 text-[var(--sm-muted)]">{a.detectedMime}</td>
                                <td className="p-3 text-[var(--sm-muted)]">
                                  {a.width ? `${a.width}×${a.height} (${a.megapixels} MP)` : a.extension.toUpperCase()}
                                </td>
                                <td className="p-3">
                                  <span className="px-2 py-0.5 rounded bg-[var(--sm-elevated)]">{a.status}</span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                }

                return (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {sorted.map((a) => {
                    const isChecked = selectedIds.includes(a.id);
                    return (
                      <div
                        key={a.id}
                        className={`relative rounded-xl bg-[var(--sm-surface)] border transition overflow-hidden flex flex-col ${
                          isChecked
                            ? "border-[var(--sm-cyan)] ring-1 ring-[var(--sm-cyan)]/40"
                            : "border-[var(--sm-border)] hover:border-[var(--sm-cyan)]/60"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectAsset(a.id)}
                          aria-label={`Select ${a.originalFilename}`}
                          className="absolute top-2.5 left-2.5 z-10 w-4 h-4 accent-cyan-400 cursor-pointer"
                        />
                        <div
                          onClick={() => openInspector(a.id)}
                          className="h-40 bg-black/30 flex items-center justify-center overflow-hidden cursor-pointer"
                        >
                          <img
                            src={`/api/assets/${a.id}/file?variant=thumb`}
                            alt={a.originalFilename}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div
                          onClick={() => openInspector(a.id)}
                          className="p-3 space-y-1 cursor-pointer"
                        >
                          <div className="text-xs font-medium truncate">{a.originalFilename}</div>
                          <div className="flex items-center justify-between text-[11px] text-[var(--sm-muted)]">
                            <span>
                              {a.width ? `${a.width}×${a.height}` : a.extension.toUpperCase()}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--sm-elevated)]">
                              {a.status}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                );
              })()}
            </div>
          )}

          {section === "inspector" && (
            <div>
              {selectedAssetId ? (
                <AssetInspectorPanel
                  assetId={selectedAssetId}
                  onDeleted={() => {
                    setSelectedAssetId(null);
                    setSection("library");
                    refreshAll();
                  }}
                  onUpdated={refreshAll}
                />
              ) : (
                <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-10 text-center text-xs text-[var(--sm-muted)] space-y-3">
                  <p>Select an asset from your Asset Library or upload one first.</p>
                  <button
                    onClick={() => setSection("library")}
                    className="px-3 py-1.5 rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] text-[var(--sm-text)] cursor-pointer"
                  >
                    Open Asset Library
                  </button>
                </div>
              )}
            </div>
          )}

          {section === "vectorcraft_studio" && (
            <VectorCraftStudio
              assets={assets}
              selectedAssetId={selectedAssetId}
              onSelectAsset={setSelectedAssetId}
              onOpenInspector={(id) => {
                openInspector(id);
                void refreshAll();
              }}
              onRefreshAssets={() => {
                void refreshAll();
              }}
              liveJob={liveVectorCraftJob}
              onClearLiveJob={() => setLiveVectorCraftJob(null)}
              onBackToLibrary={() => setSection("library")}
            />
          )}

          {section === "marketplaces" && (
            <div className="space-y-5">
              <div className="sm-holo-panel rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                <div className="md:col-span-4 h-28 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)]">
                  <GlbModelStage
                    modelUrl="/models/dashboard/marketplace-portals.glb"
                    className="w-full h-28"
                    cameraZ={3.5}
                    fallbackLabel="3D Marketplace Portals"
                  />
                </div>
                <div className="md:col-span-8 space-y-1">
                  <h2 className="text-base font-semibold">Marketplace Portals &amp; Capability Matrix</h2>
                  <p className="text-xs text-[var(--sm-muted)]">
                    Compare verified agency limits, accepted formats, and official API capabilities across 6 stock marketplaces.
                  </p>
                </div>
              </div>
              <div className="sm-card p-4 overflow-x-auto">
                <h2 className="text-sm font-semibold mb-3">
                  Marketplace Requirements & API Capability Matrix
                </h2>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--sm-border)] text-[var(--sm-muted)]">
                      <th className="py-2 pr-3">Marketplace</th>
                      <th className="py-2 pr-3">Min MP</th>
                      <th className="py-2 pr-3">Max Size</th>
                      <th className="py-2 pr-3">Title Max</th>
                      <th className="py-2 pr-3">Keywords</th>
                      <th className="py-2 pr-3">Upload API</th>
                      <th className="py-2 pr-3">Public Search</th>
                      <th className="py-2">Verified</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sm-border)]">
                    {profiles.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-3 font-medium">{p.name}</td>
                        <td className="py-2 pr-3">{p.minMegapixels ?? "N/A"}</td>
                        <td className="py-2 pr-3">{p.maxFileSizeMb} MB</td>
                        <td className="py-2 pr-3">{p.titleMaxLength}</td>
                        <td className="py-2 pr-3">
                          {p.minKeywords}–{p.maxKeywords}
                        </td>
                        <td className="py-2 pr-3">{p.capabilities.contributorUploadApi}</td>
                        <td className="py-2 pr-3">{p.capabilities.publicSearchApi}</td>
                        <td className="py-2 text-[var(--sm-muted)]">{p.lastVerifiedDate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold">{p.name}</h3>
                      <span className="text-[11px] text-[var(--sm-muted)]">
                        Rule {p.ruleVersion} · Verified {p.lastVerifiedDate}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--sm-muted)]">{p.notes}</p>
                    <div className="text-[11px] text-[var(--sm-muted)]">
                      Formats: {p.acceptedMimeTypes.join(", ")}
                    </div>
                    <div className="flex flex-wrap gap-3 pt-2 border-t border-[var(--sm-border)] text-[11px]">
                      <a
                        href={p.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[var(--sm-cyan)] hover:underline"
                      >
                        Official Guidelines →
                      </a>
                      <a
                        href={p.portalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[var(--sm-cyan)] hover:underline"
                      >
                        Contributor Portal →
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === "planner" && (
            <div className="space-y-4">
              <div className="sm-holo-panel rounded-2xl p-4 flex flex-wrap items-center gap-4">
                <div className="w-28 h-20 rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)] shrink-0">
                  <GlbModelStage
                    modelUrl="/models/dashboard/activity-timeline.glb"
                    className="w-full h-20"
                    cameraZ={3.3}
                    fallbackLabel="3D Planner"
                  />
                </div>
                <div>
                  <h2 className="text-base font-semibold">Upload Planner &amp; Workflow Pipeline</h2>
                  <p className="text-xs text-[var(--sm-muted)]">
                    Drag and drop briefs across creation, inspection, metadata, and submission stages.
                  </p>
                </div>
              </div>
              <form onSubmit={handleAddPlannerItem} className="flex flex-wrap gap-2">
                <input
                  value={newPlannerTitle}
                  onChange={(e) => setNewPlannerTitle(e.target.value)}
                  placeholder="Add a content brief or upload task..."
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                />
                <input
                  type="date"
                  value={newPlannerDue}
                  onChange={(e) => setNewPlannerDue(e.target.value)}
                  className="px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                />
                <input
                  value={newPlannerTags}
                  onChange={(e) => setNewPlannerTags(e.target.value)}
                  placeholder="Tags (comma-separated)"
                  className="w-44 px-3 py-2 rounded-lg text-xs bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Item
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {(["Idea", "To Create", "To Inspect", "Metadata Ready", "Submitted"] as const).map(
                  (col) => (
                    <div
                      key={col}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={async () => {
                        if (draggedPlannerId) {
                          await handleMovePlannerItem(draggedPlannerId, col);
                          setDraggedPlannerId(null);
                        }
                      }}
                      className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-3 space-y-2 min-h-[180px]"
                    >
                      <div className="text-xs font-semibold flex justify-between">
                        <span>{col}</span>
                        <span className="text-[var(--sm-muted)]">
                          {plannerItems.filter((i) => i.columnStatus === col).length}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {plannerItems
                          .filter((i) => i.columnStatus === col)
                          .map((item) => (
                            <div
                              key={item.id}
                              draggable
                              onDragStart={() => setDraggedPlannerId(item.id)}
                              className="p-2.5 rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] text-xs space-y-1.5 cursor-grab"
                            >
                              <div className="flex items-start justify-between gap-1">
                                <span className="font-medium">{item.title}</span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await fetch(`/api/planner?id=${encodeURIComponent(item.id)}`, {
                                      method: "DELETE",
                                    });
                                    await refreshAll();
                                  }}
                                  className="text-[var(--sm-muted)] hover:text-red-400 cursor-pointer"
                                  title="Delete item"
                                >
                                  ×
                                </button>
                              </div>
                              {item.dueDate && (
                                <div className="text-[10px] text-[var(--sm-cyan)]">Due: {item.dueDate}</div>
                              )}
                              {item.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {item.tags.map((t) => (
                                    <span key={t} className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--sm-surface)]">
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <select
                                value={item.columnStatus}
                                onChange={(e) => handleMovePlannerItem(item.id, e.target.value)}
                                className="w-full px-2 py-1 rounded text-[11px] bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                              >
                                {[
                                  "Idea",
                                  "To Create",
                                  "Created",
                                  "To Inspect",
                                  "Fix Needed",
                                  "Metadata Ready",
                                  "Ready to Submit",
                                  "Submitted",
                                  "Accepted",
                                  "Rejected",
                                ].map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {section === "exports" && (
            <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-20 h-16 rounded-xl bg-[var(--sm-elevated)]/70 border border-[var(--sm-border)] shrink-0">
                    <GlbModelStage
                      modelUrl="/models/modules/export-pod.glb"
                      className="w-full h-16"
                      cameraZ={3.3}
                      fallbackLabel="Export 3D"
                    />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold">Export Center</h2>
                    <p className="text-xs text-[var(--sm-muted)] mt-0.5">
                      Preview and download submission-ready CSV, JSON, TXT, ZIP bundles, or Portfolio/Inspection/Duplicate reports.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/api/exports?report=portfolio"
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)]"
                  >
                    Portfolio Report
                  </a>
                  <a
                    href="/api/exports?report=inspection"
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)]"
                  >
                    Inspection Report
                  </a>
                  <a
                    href="/api/exports?report=duplicates"
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)]"
                  >
                    Duplicate Report
                  </a>
                </div>
              </div>

              {/* Unified Submission Bundle (Artwork + Per-Marketplace CSVs in Same Folder) */}
              <div className="rounded-xl bg-gradient-to-r from-indigo-950/50 via-slate-900/70 to-cyan-950/40 border border-cyan-400/30 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-cyan-200">
                      Unified Submission Bundle (ZIP)
                    </h3>
                    <p className="text-[11px] text-[var(--sm-muted)] mt-0.5">
                      Downloads all asset files (.eps, .jpg, .svg, etc.) together with separate per-marketplace CSVs in the same ZIP folder.
                    </p>
                  </div>
                  <a
                    href={`/api/exports?report=submission_bundle&marketplaces=${encodeURIComponent(
                      bundleMarketplaces.join(",")
                    )}${
                      selectedIds.length > 0
                        ? `&assetIds=${encodeURIComponent(selectedIds.join(","))}`
                        : ""
                    }`}
                    className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-gradient-to-r from-indigo-500 to-cyan-500 text-white hover:opacity-95"
                  >
                    Download Submission Bundle (ZIP)
                    {selectedIds.length > 0 ? ` (${selectedIds.length} selected)` : ""}
                  </a>
                </div>
                <div className="flex flex-wrap gap-2">
                  {profiles.map((p) => {
                    const checked = bundleMarketplaces.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                          checked
                            ? "bg-cyan-500/15 border-cyan-400/50 text-cyan-200"
                            : "bg-[var(--sm-elevated)] border-[var(--sm-border)] text-[var(--sm-muted)]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setBundleMarketplaces((prev) =>
                              prev.includes(p.id)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== p.id)
                                  : prev
                                : [...prev, p.id]
                            )
                          }
                        />
                        {p.name}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-3 space-y-2"
                  >
                    <div className="text-xs font-semibold">{p.name}</div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={`/api/exports?format=csv&marketplace=${p.id}`}
                        className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-cyan)] text-slate-950 font-medium"
                      >
                        CSV
                      </a>
                      <a
                        href={`/api/exports?format=json&marketplace=${p.id}`}
                        className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                      >
                        JSON
                      </a>
                      <a
                        href={`/api/exports?format=txt&marketplace=${p.id}`}
                        className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-surface)] border border-[var(--sm-border)]"
                      >
                        TXT
                      </a>
                      <a
                        href={`/api/exports?format=zip&marketplace=${p.id}`}
                        className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-violet)] text-white font-medium"
                      >
                        ZIP
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await fetch(`/api/exports?format=csv&marketplace=${p.id}`);
                          if (r.ok) {
                            setExportPreview({
                              title: `${p.name} CSV Preview`,
                              content: await r.text(),
                            });
                          }
                        }}
                        className="px-2.5 py-1 rounded text-[11px] bg-[var(--sm-surface)] border border-[var(--sm-border)] cursor-pointer"
                      >
                        Preview
                      </button>
                      <a
                        href={p.portalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded text-[11px] text-[var(--sm-cyan)] hover:underline"
                      >
                        Portal →
                      </a>
                    </div>
                  </div>
                ))}
              </div>
              {exportPreview && (
                <div className="rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>{exportPreview.title}</span>
                    <button
                      onClick={() => setExportPreview(null)}
                      className="text-[var(--sm-muted)] hover:text-[var(--sm-text)] cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono overflow-x-auto max-h-56 p-2 rounded bg-[var(--sm-surface)]">
                    {exportPreview.content}
                  </pre>
                </div>
              )}
            </div>
          )}

          {section === "vector_lab" && <VectorLabPanel assets={assets} />}
          {section === "trends" && <TrendIntelligencePanel />}
          {section === "keywords" && <KeywordExplorerPanel />}
          {section === "opportunities" && (
            <OpportunitiesAndIdeasPanel mode="opportunities" onSavedToPlanner={refreshAll} />
          )}
          {section === "ideas" && (
            <OpportunitiesAndIdeasPanel mode="ideas" onSavedToPlanner={refreshAll} />
          )}
          {section === "calendar" && <TrendCalendarPanel onSavedToPlanner={refreshAll} />}
          {section === "analytics" && <PortfolioAnalyticsPanel />}
          {section === "rejections" && <RejectionAnalyzerPanel assets={assets} />}
          {section === "earnings" && <EarningsTrackerPanel />}
          {section === "account" && <AccountSecurityPanel />}
          {section === "help" && <HelpCenterPanel />}

          {section === "integrations" && (
            <ApiIntegrationsPanel onStatusChange={refreshAll} />
          )}

          {section === "settings" && (
            <div className="space-y-5">
              <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">Performance &amp; Motion</h2>
                    <p className="mt-1 text-xs text-[var(--sm-muted)]">
                      Turn off UI animations and 3D model rendering for a faster, lighter experience.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={animationsOff}
                    onClick={toggleAnimations}
                    className={`relative w-11 h-6 rounded-full border transition cursor-pointer ${
                      animationsOff
                        ? "bg-[var(--sm-cyan)] border-[var(--sm-cyan)]"
                        : "bg-[var(--sm-elevated)] border-[var(--sm-border)]"
                    }`}
                    title="Reduce animations and 3D"
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        animationsOff ? "translate-x-5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
                <p className="text-[11px] text-[var(--sm-muted)]">
                  Status: <span className="font-medium text-[var(--sm-text)]">{animationsOff ? "Animations and 3D are off" : "Animations and 3D are on"}</span>
                </p>
              </div>

              <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-5 space-y-3">
                <h2 className="text-sm font-semibold">Server-Side Groq Integration</h2>
                <p className="text-xs text-[var(--sm-muted)]">
                  API keys remain strictly server-side in <code>.env.local</code> (<code>GROQ_API_KEY</code>) and are never exposed to browser bundles.
                </p>
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleTestGroq}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--sm-cyan)] text-slate-950 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Test Groq Connection
                  </button>
                  {groqTestResult && (
                    <span className="text-xs text-[var(--sm-muted)]">{groqTestResult}</span>
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[var(--sm-cyan)]" />
                    <h2 className="text-sm font-semibold">Recent Job History</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        await fetch("/api/jobs", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "recover" }),
                        });
                        await refreshAll();
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
                    >
                      Recover Stale Jobs
                    </button>
                    <select
                      value={jobFilter}
                    onChange={(e) =>
                      setJobFilter(e.target.value as "all" | "completed" | "failed" | "queued")
                    }
                    className="px-2.5 py-1 rounded-lg text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)]"
                  >
                    <option value="all">All Jobs</option>
                    <option value="completed">Completed</option>
                    <option value="failed">Failed</option>
                    <option value="queued">Queued / Processing</option>
                  </select>
                  </div>
                </div>
                {!dashboard || dashboard.recentJobs.length === 0 ? (
                  <p className="text-xs text-[var(--sm-muted)]">No jobs recorded yet.</p>
                ) : (
                  <div className="divide-y divide-[var(--sm-border)] text-xs">
                    {dashboard.recentJobs
                      .filter((j) =>
                        jobFilter === "all"
                          ? true
                          : jobFilter === "queued"
                          ? j.status === "queued" || j.status === "processing" || j.status === "validating"
                          : j.status === jobFilter
                      )
                      .map((j) => (
                        <div key={j.id} className="py-2 flex items-center justify-between gap-3">
                          <div>
                            <span className="font-medium uppercase text-[10px] mr-2 px-1.5 py-0.5 rounded bg-[var(--sm-elevated)]">
                              {j.job_type}
                            </span>
                            <span>{j.message}</span>
                            {j.error_safe && (
                              <p className="text-red-400 text-[11px] mt-0.5">{j.error_safe}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {j.status === "failed" && j.asset_id && j.job_type === "analyze" && (
                              <button
                                onClick={async () => {
                                  await fetch(`/api/assets/${j.asset_id}/analyze`, { method: "POST" });
                                  await refreshAll();
                                }}
                                className="px-2 py-0.5 rounded text-[11px] bg-amber-500/15 text-amber-400 cursor-pointer"
                              >
                                Retry
                              </button>
                            )}
                            <span className="text-[11px] text-[var(--sm-muted)]">{j.status}</span>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}
            </motion.div>
          </AnimatePresence>
          </WorkspaceErrorBoundary>
        </main>
        {tourOpen && activeTourStep && (
          <section
            role="dialog"
            aria-modal="false"
            aria-labelledby="stockmind-tour-title"
            className="fixed bottom-3 left-3 right-3 z-[80] max-w-md rounded-2xl border border-cyan-300/30 bg-[var(--sm-surface)] p-4 shadow-2xl shadow-cyan-950/30 sm:bottom-6 sm:left-auto sm:right-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  Quick Tour · Step {tourStepIndex + 1} of {GUIDED_TOUR_STEPS.length}
                </div>
                <h2 id="stockmind-tour-title" className="mt-1 text-sm font-semibold">
                  {activeTourStep.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={finishGuidedTour}
                aria-label="Close quick tour"
                className="rounded-lg p-1 text-[var(--sm-muted)] hover:bg-[var(--sm-elevated)] hover:text-[var(--sm-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--sm-muted)]">
              {activeTourStep.description}
            </p>
            <div className="mt-3 flex gap-1" aria-hidden="true">
              {GUIDED_TOUR_STEPS.map((step, index) => (
                <span
                  key={step.section}
                  className={`h-1 flex-1 rounded-full ${
                    index <= tourStepIndex ? "bg-cyan-300" : "bg-[var(--sm-border)]"
                  }`}
                />
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={finishGuidedTour}
                className="text-xs text-[var(--sm-muted)] hover:text-[var(--sm-text)]"
              >
                Skip tour
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => navigateTour(tourStepIndex - 1)}
                  disabled={tourStepIndex === 0}
                  className="rounded-lg border border-[var(--sm-border)] px-3 py-1.5 text-xs disabled:opacity-40"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() =>
                    tourStepIndex === GUIDED_TOUR_STEPS.length - 1
                      ? finishGuidedTour()
                      : navigateTour(tourStepIndex + 1)
                  }
                  className="rounded-lg bg-cyan-300 px-3 py-1.5 text-xs font-semibold text-slate-950"
                >
                  {tourStepIndex === GUIDED_TOUR_STEPS.length - 1 ? "Finish" : "Next"}
                </button>
              </div>
            </div>
          </section>
        )}
        {selfRepairOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="self-repair-title"
              className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="self-repair-title" className="text-base font-semibold">
                    Runtime Self-Repair
                  </h2>
                  <p className="mt-1 text-xs text-[var(--sm-muted)]">
                    Groq diagnoses the issue and may offer a safe app reload. It cannot change code or user data.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelfRepairOpen(false)}
                  aria-label="Close self-repair"
                  className="rounded-lg p-1.5 text-[var(--sm-muted)] hover:bg-[var(--sm-elevated)] hover:text-[var(--sm-text)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {runtimeIssues.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--sm-muted)]">
                    Captured browser issues
                  </div>
                  {runtimeIssues.map((issue, index) => (
                    <button
                      key={`${issue.occurredAt}:${index}`}
                      type="button"
                      onClick={() => setSelfRepairText(issue.message)}
                      className="block w-full truncate rounded-lg border border-[var(--sm-border)] bg-[var(--sm-elevated)] px-3 py-2 text-left text-xs hover:border-[var(--sm-cyan)]"
                    >
                      <span className="mr-2 text-[var(--sm-muted)]">{issue.section}</span>
                      {issue.message}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setRuntimeIssues([])}
                    className="text-[11px] text-[var(--sm-muted)] hover:text-[var(--sm-text)]"
                  >
                    Clear captured issues
                  </button>
                </div>
              )}

              <label className="block space-y-1.5 text-xs">
                <span>Issue description or captured error</span>
                <textarea
                  value={selfRepairText}
                  onChange={(event) => setSelfRepairText(event.target.value)}
                  maxLength={1200}
                  rows={4}
                  placeholder="Describe what happened, or select a captured error above."
                  className="w-full resize-y rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] p-3 text-xs focus:outline-none focus:border-[var(--sm-cyan)]"
                />
              </label>

              <div className="rounded-lg border border-amber-400/20 bg-amber-500/5 p-2.5 text-[11px] text-[var(--sm-muted)]">
                Only the short issue text and current app section are sent to Groq after you click Diagnose.
                Source files, credentials, and uploaded assets are not included.
              </div>

              {selfRepairError && (
                <div role="alert" className="rounded-lg bg-red-500/10 p-2.5 text-xs text-red-300">
                  {selfRepairError}
                </div>
              )}

              {selfRepairResult && (
                <div className="space-y-3 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-elevated)] p-3">
                  <div>
                    <div className="text-xs font-semibold">Diagnosis</div>
                    <p className="mt-1 text-xs text-[var(--sm-muted)]">{selfRepairResult.diagnosis}</p>
                  </div>
                  <div>
                    <div className="text-xs font-semibold">Likely cause</div>
                    <p className="mt-1 text-xs text-[var(--sm-muted)]">{selfRepairResult.likelyCause}</p>
                  </div>
                  <ol className="list-decimal space-y-1 pl-5 text-xs text-[var(--sm-muted)]">
                    {selfRepairResult.steps.map((step, index) => (
                      <li key={`${index}:${step}`}>{step}</li>
                    ))}
                  </ol>
                  {selfRepairResult.recoveryAction === "reload_app" ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm("Reload StockMind now? Unsaved work may be lost.")) {
                          window.location.reload();
                        }
                      }}
                      className="rounded-lg bg-cyan-500/20 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30"
                    >
                      Apply safe recovery: Reload app
                    </button>
                  ) : (
                    <p className="text-[11px] text-amber-200">
                      No automatic action was applied; follow the suggested steps.
                    </p>
                  )}
                  <div className="text-[10px] text-[var(--sm-muted)]">
                    Diagnosed by {selfRepairResult.modelId}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelfRepairOpen(false)}
                  className="rounded-lg border border-[var(--sm-border)] px-3 py-2 text-xs hover:bg-[var(--sm-elevated)]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => void diagnoseRuntimeIssue()}
                  disabled={selfRepairLoading || !selfRepairText.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-violet-500 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-50"
                >
                  <Wrench className={`h-3.5 w-3.5 ${selfRepairLoading ? "animate-spin" : ""}`} />
                  {selfRepairLoading ? "Diagnosing…" : "Diagnose with Groq"}
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
    </MotionConfig>
  );
}

function KpiCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-[var(--sm-surface)] border border-[var(--sm-border)] p-4">
      <div className="text-xs text-[var(--sm-muted)]">{label}</div>
      <div className="text-2xl font-bold mt-1 tracking-tight">{value}</div>
    </div>
  );
}
