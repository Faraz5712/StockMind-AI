"use client";

import { useEffect } from "react";

const RELOAD_GUARD_KEY = "stockmind.autoReloadAt";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const msg = error?.message || "";
    const isChunkError = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(msg);
    if (isChunkError) {
      const lastReload = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || "0");
      if (Date.now() - lastReload > 15_000) {
        window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
        window.location.reload();
      }
    }
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--sm-bg)] text-[var(--sm-text)] p-6">
      <div className="max-w-md w-full sm-card p-6 space-y-4">
        <h2 className="text-base font-semibold">StockMind AI recovered from an unexpected error</h2>
        <p className="text-xs text-[var(--sm-muted)] break-words">
          {error?.message || "An unexpected client error occurred."}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="px-3.5 py-2 rounded-xl text-xs sm-btn-primary cursor-pointer"
          >
            Auto-Recover
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3.5 py-2 rounded-xl text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] cursor-pointer"
          >
            Reload App
          </button>
        </div>
      </div>
    </div>
  );
}
