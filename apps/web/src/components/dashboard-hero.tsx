"use client";

import { useEffect, useRef } from "react";
import { useT } from "./lang";

interface HeroMetric {
  label: string;
  value: string;
  sub?: string;
  tone?: "accent" | "good" | "warn" | "info";
}

function AnimatedValue({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove("animate-count-up");
    void el.offsetWidth; // reflow
    el.classList.add("animate-count-up");
  }, [value]);
  return <span ref={ref} className="animate-count-up">{value}</span>;
}

const TONE_DOT: Record<string, string> = {
  accent: "bg-accent",
  good: "bg-good",
  warn: "bg-warn",
  info: "bg-info",
};

export function DashboardHero({
  title,
  subtitle,
  metrics,
  live,
  liveActions,
}: {
  title: string;
  subtitle: string;
  metrics: HeroMetric[];
  live?: boolean;
  liveActions?: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="hero-mesh mb-6 p-5 sm:p-6">
      {/* Decorative floating orbs */}
      <div className="float-orb" style={{ width: 180, height: 180, top: "-20%", left: "10%", background: "rgb(var(--accent) / 0.08)", animationDelay: "0s" }} />
      <div className="float-orb" style={{ width: 120, height: 120, bottom: "-10%", right: "15%", background: "rgb(var(--accent2) / 0.06)", animationDelay: "-3s" }} />

      {/* Header row */}
      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
              <span className="gradient-text">{title}</span>
            </h1>
            {live && (
              <span className="flex items-center gap-1.5 rounded-lg bg-good/10 px-2 py-0.5 text-[11px] font-semibold text-good">
                <span className="status-dot status-dot-on" />
                {t("Live")}
              </span>
            )}
          </div>
          <p className="mt-1.5 max-w-2xl text-sm text-muted leading-relaxed">{subtitle}</p>
        </div>
        {liveActions && <div className="flex items-center gap-2">{liveActions}</div>}
      </div>

      {/* Metrics grid */}
      <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {metrics.map((m) => (
          <div key={m.label} className="metric-tile">
            <div className="flex items-center gap-1.5">
              <span className={`status-dot ${TONE_DOT[m.tone ?? "accent"]}`} />
              <span className="text-[10px] font-semibold uppercase tracking-widest text-muted">{m.label}</span>
            </div>
            <div className="mt-1.5 text-xl font-bold tabular-nums sm:text-2xl">
              <AnimatedValue value={m.value} />
            </div>
            {m.sub && <div className="mt-0.5 text-[11px] text-muted">{m.sub}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
