"use client";

import type { DataClass } from "@/lib/types";

export function DataClassBadge({ dataClass }: { dataClass: DataClass }) {
  const styles: Record<DataClass, string> = {
    Verified: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    Observed: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
    Estimated: "bg-violet-500/15 text-violet-400 border-violet-500/30",
    Unknown: "bg-slate-500/15 text-slate-400 border-slate-500/30",
  };

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full border ${styles[dataClass]}`}
      title={`Data classification: ${dataClass}`}
    >
      {dataClass}
    </span>
  );
}
