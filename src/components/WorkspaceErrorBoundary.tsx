"use client";

import React from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

interface Props {
  sectionKey: string;
  onAutoHeal?: (message: string) => void;
  onResetToOverview?: () => void;
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
  autoRetries: number;
}

/**
 * Isolates section-level React render crashes and attempts automatic recovery
 * before presenting manual fallback controls.
 */
export class WorkspaceErrorBoundary extends React.Component<Props, State> {
  private retryTimer: number | null = null;

  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: "", autoRetries: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      hasError: true,
      errorMessage: error?.message || "Unexpected rendering error.",
    };
  }

  componentDidCatch(error: Error) {
    const msg = error?.message || "Unexpected rendering error.";
    this.props.onAutoHeal?.(msg);

    if (this.state.autoRetries < 1) {
      this.retryTimer = window.setTimeout(() => {
        this.setState((prev) => ({
          hasError: false,
          errorMessage: "",
          autoRetries: prev.autoRetries + 1,
        }));
      }, 350);
    }
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.sectionKey !== this.props.sectionKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: "", autoRetries: 0 });
    }
  }

  componentWillUnmount() {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="sm-card p-6 space-y-4 border-amber-400/30 bg-amber-500/5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm font-semibold">Section recovered from a runtime error</h3>
            <p className="text-xs text-[var(--sm-muted)] break-words">
              {this.state.errorMessage}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: "", autoRetries: 0 })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm-btn-primary cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry Section
          </button>
          {this.props.onResetToOverview && (
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: "", autoRetries: 0 });
                this.props.onResetToOverview?.();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-cyan)] cursor-pointer"
            >
              Return to Overview
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-[var(--sm-elevated)] border border-[var(--sm-border)] hover:border-[var(--sm-violet)] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reload App
          </button>
        </div>
      </div>
    );
  }
}
