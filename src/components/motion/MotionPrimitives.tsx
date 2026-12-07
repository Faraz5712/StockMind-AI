"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useSpring } from "framer-motion";
import { useAnimationsOff } from "./useAnimationsOff";

export function AnimatedCounter({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  className = "",
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const reduced = useAnimationsOff();
  const spring = useSpring(reduced ? value : 0, { stiffness: 120, damping: 22 });
  const [display, setDisplay] = useState<string>(
    `${prefix}${value.toFixed(decimals)}${suffix}`
  );

  useEffect(() => {
    if (reduced) {
      setDisplay(`${prefix}${value.toFixed(decimals)}${suffix}`);
      return;
    }
    spring.set(value);
    const unsub = spring.on("change", (latest) => {
      setDisplay(`${prefix}${latest.toFixed(decimals)}${suffix}`);
    });
    return () => unsub();
  }, [value, decimals, prefix, suffix, reduced, spring]);

  return <span className={className}>{display}</span>;
}

export function StaggerGrid({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const reduced = useAnimationsOff();
  return (
    <motion.div
      initial={reduced ? false : "hidden"}
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: { staggerChildren: 0.045 },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const reduced = useAnimationsOff();
  return (
    <motion.div
      initial={reduced ? false : "hidden"}
      animate={reduced ? "visible" : undefined}
      variants={{
        hidden: reduced
          ? { opacity: 1, y: 0, scale: 1 }
          : { opacity: 0, y: 12, scale: 0.985 },
        visible: reduced
          ? { opacity: 1, y: 0, scale: 1, transition: { duration: 0 } }
          : {
              opacity: 1,
              y: 0,
              scale: 1,
              transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
            },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function SpotlightCard({
  children,
  className = "",
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  return (
    <div
      ref={ref}
      onClick={onClick}
      onMouseMove={(e) => {
        if (!ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        setSpot({ x: e.clientX - rect.left, y: e.clientY - rect.top, active: true });
      }}
      onMouseLeave={() => setSpot((s) => ({ ...s, active: false }))}
      className={`relative overflow-hidden sm-card sm-card-interactive ${className}`}
    >
      {spot.active && (
        <div
          className="pointer-events-none absolute -inset-px transition-opacity duration-200"
          style={{
            background: `radial-gradient(260px circle at ${spot.x}px ${spot.y}px, rgba(139, 92, 246, 0.14), rgba(34, 211, 238, 0.06) 45%, transparent 75%)`,
          }}
        />
      )}
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}

export function AnimatedTabs<T extends string>({
  tabs,
  active,
  onChange,
  layoutId = "sm-tab-pill",
  className = "",
}: {
  tabs: ReadonlyArray<{ id: T; label: string }>;
  active: T;
  onChange: (id: T) => void;
  layoutId?: string;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex flex-wrap gap-1 p-1 rounded-xl bg-[var(--sm-elevated)] border border-[var(--sm-border)] ${className}`}
    >
      {tabs.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={`relative px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              isActive ? "text-white" : "text-[var(--sm-muted)] hover:text-[var(--sm-text)]"
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: "spring", stiffness: 380, damping: 30 }}
                className="absolute inset-0 rounded-lg bg-gradient-to-r from-[var(--sm-blue)] to-[var(--sm-violet)] shadow-md shadow-violet-500/30"
              />
            )}
            <span className="relative z-10">{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function RadialGauge({
  value,
  size = 64,
  stroke = 6,
  color = "#22d3ee",
  label,
}: {
  value: number | null;
  size?: number;
  stroke?: number;
  color?: string;
  label?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0 : Math.min(100, Math.max(0, value));
  const offset = c - (pct / 100) * c;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgba(148,163,184,0.16)"
          strokeWidth={stroke}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={value === null ? "rgba(148,163,184,0.25)" : color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xs font-bold leading-none">
          {value !== null ? `${Math.round(value)}%` : "N/A"}
        </span>
        {label && <span className="text-[9px] text-[var(--sm-muted)] mt-0.5">{label}</span>}
      </div>
    </div>
  );
}

export function AmbientBackdrop() {
  const reduced = useAnimationsOff();
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div className="absolute inset-0 sm-grid-bg opacity-65" />
      <div
        className={`absolute -top-40 -left-32 w-[520px] h-[520px] rounded-full blur-[130px] opacity-25 bg-violet-600/40 ${
          reduced ? "" : "animate-pulse"
        }`}
      />
      <div className="absolute top-1/3 -right-40 w-[460px] h-[460px] rounded-full blur-[140px] opacity-20 bg-cyan-500/35" />
      <div className="absolute -bottom-48 left-1/3 w-[500px] h-[500px] rounded-full blur-[150px] opacity-15 bg-blue-600/35" />
    </div>
  );
}
