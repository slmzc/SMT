"use client";

import { useT } from "@/components/lang";
import { useMemo, type ReactNode } from "react";
import type {
  OhlcCandle, FearGreedItem, VolumeItem, ExchangeDerivative, BtcAnalysis,
} from "@/lib/btc-data";

// ── Helpers ──

function fmt(n: number | null | undefined, d = 2): string {
  if (n == null) return "—";
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(d)}B`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(d)}M`;
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(d)}K`;
  return n.toFixed(d);
}

function fmtPrice(n: number | null | undefined): string {
  if (n == null) return "—";
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function fmtPct(n: number | null | undefined): string {
  if (n == null) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// ── Mini SVG chart components ──

function MiniAreaChart({ data, color, height = 60 }: { data: number[]; color: string; height?: number }) {
  if (data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const w = 100;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${height - ((v - min) / range) * (height - 4)}`);
  const fill = [`0,${height}`, ...pts, `${w},${height}`].join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="w-full" preserveAspectRatio="none" style={{ height }}>
      <polygon points={fill} fill={color} opacity="0.15" />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Horizontal bar chart for exchange comparison */
function HorizontalBars({ items, color, formatVal }: {
  items: { label: string; value: number }[];
  color: string;
  formatVal: (v: number) => string;
}) {
  if (!items.length) return null;
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return (
    <div className="space-y-1.5">
      {items.map((item, i) => {
        const pct = Math.min(100, (Math.abs(item.value) / max) * 100);
        const isNeg = item.value < 0;
        return (
          <div key={i} className="flex items-center gap-2 text-[11px]">
            <span className="w-16 truncate text-right text-muted">{item.label}</span>
            <div className="relative flex-1 h-5 rounded bg-line/30">
              <div
                className="absolute inset-y-0 left-0 rounded"
                style={{ width: `${pct}%`, background: isNeg ? "#ef4444" : color, opacity: 0.7 }}
              />
            </div>
            <span className="w-20 text-right tabular-nums font-medium">{formatVal(item.value)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Fear & Greed color band */
function fgColor(val: number): string {
  if (val <= 20) return "#ef4444"; // extreme fear
  if (val <= 40) return "#f97316"; // fear
  if (val <= 60) return "#eab308"; // neutral
  if (val <= 80) return "#22c55e"; // greed
  return "#16a34a"; // extreme greed
}

// ── Section card ──

function Section({ title, children, className = "" }: { title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`card card-pad space-y-3 ${className}`}>
      <h3 className="text-sm font-semibold text-fg/80">{title}</h3>
      {children}
    </div>
  );
}

function MetricBox({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "good" | "bad" | "warn" | "accent" }) {
  const color = tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : tone === "accent" ? "text-accent" : "text-fg";
  return (
    <div className="rounded-xl border border-line bg-raised/50 px-3 py-2">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${color}`}>{value}</div>
      {sub ? <div className="text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

// ── Signal gauge ──

function SignalGauge({ score, signal }: { score: number; signal: "bullish" | "bearish" | "neutral" }) {
  const pct = (score + 100) / 2;
  const color = signal === "bullish" ? "#22c55e" : signal === "bearish" ? "#ef4444" : "#eab308";
  return (
    <div className="space-y-2">
      <div className="relative h-3 overflow-hidden rounded-full" style={{ background: "linear-gradient(to right, #ef4444, #eab308, #22c55e)" }}>
        <div className="absolute top-0 h-full w-1 rounded-full bg-white shadow-md" style={{ left: `calc(${pct}% - 2px)` }} />
      </div>
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-bad font-medium">Bearish</span>
        <span className="font-bold" style={{ color }}>{signal.charAt(0).toUpperCase() + signal.slice(1)} ({score > 0 ? "+" : ""}{score})</span>
        <span className="text-good font-medium">Bullish</span>
      </div>
    </div>
  );
}

// ── Main dashboard ──

export interface BtcDashboardProps {
  analysis: BtcAnalysis;
  price: OhlcCandle[];
  fearGreed: FearGreedItem[];
  volumes: VolumeItem[];
  exchanges: ExchangeDerivative[];
  isDemo: boolean;
  updatedAt: string;
  fetchErrors?: string[];
}

export function BtcDashboard({
  analysis, price, fearGreed, volumes, exchanges, isDemo, updatedAt, fetchErrors,
}: BtcDashboardProps) {
  const t = useT();

  const priceData = useMemo(() => price.map((c) => c.c), [price]);
  const fgData = useMemo(() => fearGreed.map((f) => f.value), [fearGreed]);
  const volData = useMemo(() => volumes.map((v) => v.volume), [volumes]);

  const oiItems = useMemo(() => exchanges.slice(0, 10).map((e) => ({
    label: e.exchange,
    value: e.openInterest,
  })), [exchanges]);

  const fundingItems = useMemo(() => exchanges.slice(0, 10).map((e) => ({
    label: e.exchange,
    value: e.fundingRate,
  })), [exchanges]);

  const latestFG = fearGreed.length ? fearGreed[fearGreed.length - 1]! : null;

  return (
    <div className="space-y-4">
      {/* ── Fetch Errors (debug) ── */}
      {fetchErrors && fetchErrors.length > 0 && (
        <div className="rounded-lg border border-bad/30 bg-bad/5 p-3 text-sm">
          <div className="font-semibold text-bad mb-1">⚠️ {t("API fetch errors")}:</div>
          <ul className="list-disc list-inside space-y-0.5 text-xs text-muted">
            {fetchErrors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </div>
      )}

      {/* ── Hero: Price + Signal ── */}
      <div className="card overflow-hidden">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-widest text-muted">Bitcoin</div>
            <div className="text-3xl font-black tabular-nums tracking-tight">{fmtPrice(analysis.currentPrice)}</div>
            <div className={`text-sm font-semibold tabular-nums ${(analysis.priceChange24hPct ?? 0) >= 0 ? "text-good" : "text-bad"}`}>
              {fmtPct(analysis.priceChange24hPct)} <span className="text-muted font-normal">30d</span>
            </div>
          </div>
          <div className="w-full max-w-xs space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{t("Direction Signal")}</div>
            <SignalGauge score={analysis.signalScore} signal={analysis.signal} />
          </div>
        </div>
        <div className="border-t border-line">
          <MiniAreaChart data={priceData} color={priceData.length > 1 && priceData[priceData.length - 1]! >= priceData[0]! ? "#22c55e" : "#ef4444"} height={80} />
        </div>
      </div>

      {/* ── Key Metrics Row (4 boxes) ── */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <MetricBox
          label={t("Total Open Interest")}
          value={analysis.totalOi != null ? `$${fmt(analysis.totalOi)}` : "—"}
          sub={exchanges.length ? `${exchanges.length} ${t("exchanges")}` : undefined}
        />
        <MetricBox
          label={t("Avg Funding Rate")}
          value={analysis.avgFundingRate != null ? `${(analysis.avgFundingRate * 100).toFixed(4)}%` : "—"}
          tone={analysis.avgFundingRate != null ? (analysis.avgFundingRate > 0.01 ? "bad" : analysis.avgFundingRate < -0.005 ? "good" : undefined) : undefined}
        />
        <MetricBox
          label={t("Fear & Greed")}
          value={analysis.fearGreed != null ? (
            <span style={{ color: fgColor(analysis.fearGreed) }}>{analysis.fearGreed}</span>
          ) : "—"}
          sub={analysis.fearGreedLabel}
          tone={analysis.fearGreed != null ? (analysis.fearGreed <= 25 ? "bad" : analysis.fearGreed >= 75 ? "good" : "warn") : undefined}
        />
        <MetricBox
          label={t("24h Volume")}
          value={analysis.totalVolume24h != null ? `$${fmt(analysis.totalVolume24h)}` : "—"}
        />
      </div>

      {/* ── Signal Reasons ── */}
      <Section title={<span className="flex items-center gap-2">📊 {t("Analysis Signals")}</span>}>
        {analysis.signalReasons.length ? (
          <ul className="space-y-1.5">
            {analysis.signalReasons.map((r, i) => {
              const isBullish = r.includes("bullish") || r.includes("short squeeze") || r.includes("accumulation") || r.includes("trending up") || r.includes("improving") || r.includes("increasing") || r.includes("Moderate positive");
              const isBearish = r.includes("bearish") || r.includes("over-leveraged") || r.includes("caution") || r.includes("trending down") || r.includes("declining") || r.includes("Extreme Greed");
              return (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white ${isBullish ? "bg-good" : isBearish ? "bg-bad" : "bg-warn"}`}>
                    {isBullish ? "▲" : isBearish ? "▼" : "●"}
                  </span>
                  <span>{r}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="text-sm text-muted">{t("No strong signals detected")}</p>}
      </Section>

      {/* ── Charts Grid (2×2) ── */}
      <div className="grid gap-3 md:grid-cols-2">
        {/* Fear & Greed Time Series */}
        <Section title={<span>😨 {t("Fear & Greed Index")} (30d)</span>}>
          <div className="relative">
            <MiniAreaChart data={fgData} color={latestFG ? fgColor(latestFG.value) : "#eab308"} height={80} />
            {/* Zone labels */}
            <div className="mt-1 flex justify-between text-[9px] text-muted">
              <span style={{ color: "#ef4444" }}>{t("Extreme Fear")}</span>
              <span style={{ color: "#eab308" }}>{t("Neutral")}</span>
              <span style={{ color: "#16a34a" }}>{t("Extreme Greed")}</span>
            </div>
          </div>
          <div className="flex justify-between text-[10px] text-muted">
            <span>{fearGreed.length ? fmtDate(fearGreed[0]!.t) : ""}</span>
            {latestFG ? <span className="font-semibold" style={{ color: fgColor(latestFG.value) }}>{latestFG.value} — {latestFG.label}</span> : null}
            <span>{fearGreed.length ? fmtDate(fearGreed[fearGreed.length - 1]!.t) : ""}</span>
          </div>
        </Section>

        {/* Volume Time Series */}
        <Section title={<span>📊 {t("Daily Volume")} (30d)</span>}>
          <MiniAreaChart data={volData} color="#6366f1" height={80} />
          <div className="flex justify-between text-[10px] text-muted">
            <span>{volumes.length ? fmtDate(volumes[0]!.t) : ""}</span>
            {volumes.length ? <span>${fmt(volumes[volumes.length - 1]!.volume)}</span> : null}
            <span>{volumes.length ? fmtDate(volumes[volumes.length - 1]!.t) : ""}</span>
          </div>
        </Section>

        {/* OI by Exchange */}
        <Section title={<span>🏦 {t("Open Interest by Exchange")}</span>}>
          <HorizontalBars
            items={oiItems}
            color="#6366f1"
            formatVal={(v) => `$${fmt(v)}`}
          />
        </Section>

        {/* Funding Rate by Exchange */}
        <Section title={<span>💰 {t("Funding Rate by Exchange")}</span>}>
          <HorizontalBars
            items={fundingItems}
            color="#22c55e"
            formatVal={(v) => `${(v * 100).toFixed(4)}%`}
          />
        </Section>
      </div>

      {/* ── Footer ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted">
        <span>{t("Data source")}: CoinGecko + Alternative.me · {t("Updated")} {updatedAt}</span>
        {isDemo ? <span className="rounded-md bg-bad/15 px-2 py-0.5 text-[10px] font-semibold text-bad">SYNTHETIC DATA</span> : null}
        <span>{t("Free tier endpoints")} · {t("No API key required")}</span>
      </div>
    </div>
  );
}
