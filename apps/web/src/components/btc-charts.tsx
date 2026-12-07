"use client";

import { useT } from "@/components/lang";
import { useMemo, useState, type ReactNode } from "react";
import type {
  OhlcCandle, OiHistoryItem, FundingRateItem, LongShortItem,
  LiquidationItem, TakerBuySellItem, OrderBookDepthItem, BtcAnalysis,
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

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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

function BarChart({ data, colors, height = 100, labels }: { data: { a: number; b: number }[]; colors: [string, string]; height?: number; labels?: [string, string] }) {
  if (!data.length) return null;
  const max = Math.max(...data.map((d) => Math.max(d.a, d.b)), 1);
  const barW = 100 / data.length;
  return (
    <div>
      <svg viewBox={`0 0 100 ${height}`} className="w-full" preserveAspectRatio="none" style={{ height }}>
        {data.map((d, i) => {
          const ha = (d.a / max) * (height - 2);
          const hb = (d.b / max) * (height - 2);
          const x = i * barW;
          return (
            <g key={i}>
              <rect x={x} y={height - ha} width={barW * 0.45} height={ha} fill={colors[0]} rx="0.5" />
              <rect x={x + barW * 0.5} y={height - hb} width={barW * 0.45} height={hb} fill={colors[1]} rx="0.5" />
            </g>
          );
        })}
      </svg>
      {labels ? (
        <div className="mt-1 flex gap-3 text-[10px] text-muted">
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: colors[0] }} />{labels[0]}</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: colors[1] }} />{labels[1]}</span>
        </div>
      ) : null}
    </div>
  );
}

function StackedBar({ a, b, colorA, colorB, labelA, labelB }: { a: number; b: number; colorA: string; colorB: string; labelA: string; labelB: string }) {
  const total = a + b || 1;
  const pctA = (a / total) * 100;
  return (
    <div className="space-y-1">
      <div className="flex h-6 overflow-hidden rounded-lg">
        <div style={{ width: `${pctA}%`, background: colorA }} className="flex items-center justify-center text-[10px] font-bold text-white transition-all">{pctA.toFixed(1)}%</div>
        <div style={{ width: `${100 - pctA}%`, background: colorB }} className="flex items-center justify-center text-[10px] font-bold text-white transition-all">{(100 - pctA).toFixed(1)}%</div>
      </div>
      <div className="flex justify-between text-[10px] text-muted">
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: colorA }} />{labelA}</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: colorB }} />{labelB}</span>
      </div>
    </div>
  );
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
  // -100..+100 → 0..100 on the bar
  const pct = (score + 100) / 2;
  const color = signal === "bullish" ? "#22c55e" : signal === "bearish" ? "#ef4444" : "#eab308";
  const bg = signal === "bullish" ? "bg-good/15" : signal === "bearish" ? "bg-bad/15" : "bg-warn/15";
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
  oi: OiHistoryItem[];
  funding: FundingRateItem[];
  longShort: LongShortItem[];
  liquidations: LiquidationItem[];
  takerVol: TakerBuySellItem[];
  orderBook: OrderBookDepthItem[];
  isDemo: boolean;
  updatedAt: string;
  fetchErrors?: string[];
}

export function BtcDashboard({
  analysis, price, oi, funding, longShort, liquidations, takerVol, orderBook, isDemo, updatedAt, fetchErrors,
}: BtcDashboardProps) {
  const t = useT();
  const [expanded, setExpanded] = useState<string | null>(null);

  const priceData = useMemo(() => price.map((c) => c.c), [price]);
  const oiData = useMemo(() => oi.map((c) => c.c), [oi]);
  const fundingData = useMemo(() => funding.map((c) => c.c * 100), [funding]);

  const liqBars = useMemo(() => liquidations.slice(-24).map((l) => ({
    a: l.longLiquidationUsd,
    b: l.shortLiquidationUsd,
  })), [liquidations]);

  const takerBars = useMemo(() => takerVol.slice(-24).map((v) => ({
    a: v.buyVolume,
    b: v.sellVolume,
  })), [takerVol]);

  const obBars = useMemo(() => orderBook.slice(-24).map((o) => ({
    a: o.bidAmount,
    b: o.askAmount,
  })), [orderBook]);

  const latestLS = longShort.length ? longShort[longShort.length - 1]! : null;
  const latestTaker = takerVol.length ? takerVol[takerVol.length - 1]! : null;
  const latestOb = orderBook.length ? orderBook[orderBook.length - 1]! : null;

  // 24h liq totals
  const recent6 = liquidations.slice(-6);
  const totalLiqLong = recent6.reduce((s, l) => s + l.longLiquidationUsd, 0);
  const totalLiqShort = recent6.reduce((s, l) => s + l.shortLiquidationUsd, 0);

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
              {fmtPct(analysis.priceChange24hPct)} <span className="text-muted font-normal">24h</span>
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

      {/* ── Key Metrics Row ── */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <MetricBox
          label={t("Open Interest")}
          value={`$${fmt(analysis.totalOi)}`}
          sub={analysis.oiChange24hPct != null ? <span className={(analysis.oiChange24hPct ?? 0) >= 0 ? "text-good" : "text-bad"}>{fmtPct(analysis.oiChange24hPct)} 24h</span> : undefined}
        />
        <MetricBox
          label={t("Funding Rate")}
          value={analysis.fundingRate != null ? `${(analysis.fundingRate * 100).toFixed(4)}%` : "—"}
          tone={analysis.fundingRate != null ? (analysis.fundingRate > 0.01 ? "bad" : analysis.fundingRate < -0.01 ? "good" : undefined) : undefined}
        />
        <MetricBox
          label={t("Long Ratio")}
          value={analysis.longRatio != null ? `${analysis.longRatio.toFixed(1)}%` : "—"}
          tone={analysis.longRatio != null ? (analysis.longRatio > 55 ? "bad" : analysis.longRatio < 45 ? "good" : undefined) : undefined}
        />
        <MetricBox
          label={t("24h Liquidation")}
          value={`$${fmt(totalLiqLong + totalLiqShort)}`}
          sub={<span>L: <span className="text-bad">${fmt(totalLiqLong)}</span> / S: <span className="text-good">${fmt(totalLiqShort)}</span></span>}
        />
        <MetricBox
          label={t("Taker Buy %")}
          value={analysis.takerBuyRatio != null ? `${(analysis.takerBuyRatio * 100).toFixed(1)}%` : "—"}
          tone={analysis.takerBuyRatio != null ? (analysis.takerBuyRatio > 0.55 ? "good" : analysis.takerBuyRatio < 0.45 ? "bad" : undefined) : undefined}
        />
        <MetricBox
          label={t("Order Book Bias")}
          value={analysis.orderBookBias != null ? `${(analysis.orderBookBias * 100).toFixed(1)}%` : "—"}
          sub={analysis.orderBookBias != null ? (analysis.orderBookBias > 0 ? t("Bid heavy") : t("Ask heavy")) : undefined}
          tone={analysis.orderBookBias != null ? (analysis.orderBookBias > 0.1 ? "good" : analysis.orderBookBias < -0.1 ? "bad" : undefined) : undefined}
        />
      </div>

      {/* ── Signal Reasons ── */}
      <Section title={<span className="flex items-center gap-2">📊 {t("Analysis Signals")}</span>}>
        {analysis.signalReasons.length ? (
          <ul className="space-y-1.5">
            {analysis.signalReasons.map((r, i) => {
              const isBullish = r.includes("bullish") || r.includes("buying") || r.includes("Rising OI with rising") || r.includes("short squeeze") || r.includes("short liquidations") || r.includes("buy support") || r.includes("Price up") || r.includes("Moderate positive");
              const isBearish = r.includes("bearish") || r.includes("selling") || r.includes("over-leveraged") || r.includes("sell pressure") || r.includes("long liquidations") || r.includes("Price down");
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

      {/* ── Charts Grid ── */}
      <div className="grid gap-3 md:grid-cols-2">
        {/* Open Interest */}
        <Section title={<span>📈 {t("Open Interest")}</span>}>
          <MiniAreaChart data={oiData} color="#6366f1" height={80} />
          <div className="flex justify-between text-[10px] text-muted">
            <span>{oi.length ? fmtDate(oi[0]!.t) : ""}</span>
            <span>${fmt(analysis.totalOi)}</span>
            <span>{oi.length ? fmtDate(oi[oi.length - 1]!.t) : ""}</span>
          </div>
        </Section>

        {/* Funding Rate */}
        <Section title={<span>💰 {t("Funding Rate")}</span>}>
          <MiniAreaChart data={fundingData} color={fundingData.length && fundingData[fundingData.length - 1]! >= 0 ? "#22c55e" : "#ef4444"} height={80} />
          <div className="flex justify-between text-[10px] text-muted">
            <span>{funding.length ? fmtDate(funding[0]!.t) : ""}</span>
            <span>{analysis.fundingRate != null ? `${(analysis.fundingRate * 100).toFixed(4)}%` : "—"}</span>
            <span>{funding.length ? fmtDate(funding[funding.length - 1]!.t) : ""}</span>
          </div>
        </Section>

        {/* Long/Short Ratio */}
        <Section title={<span>⚖️ {t("Long/Short Ratio")}</span>}>
          {latestLS ? (
            <StackedBar
              a={latestLS.longRate}
              b={latestLS.shortRate}
              colorA="#22c55e"
              colorB="#ef4444"
              labelA={`${t("Long")} ${latestLS.longRate.toFixed(1)}%`}
              labelB={`${t("Short")} ${latestLS.shortRate.toFixed(1)}%`}
            />
          ) : <p className="text-sm text-muted">—</p>}
          <div className="mt-2 text-[10px] text-muted">{t("Global accounts ratio across exchanges")}</div>
        </Section>

        {/* Liquidations */}
        <Section title={<span>🔥 {t("Liquidations (Estimated)")}</span>}>
          <BarChart data={liqBars} colors={["#ef4444", "#22c55e"]} labels={[t("Long Liq"), t("Short Liq")]} height={80} />
          <div className="mt-1 flex justify-between text-[10px] text-muted">
            <span>24h {t("Long")}: <span className="text-bad">${fmt(totalLiqLong)}</span></span>
            <span>24h {t("Short")}: <span className="text-good">${fmt(totalLiqShort)}</span></span>
          </div>
        </Section>

        {/* Taker Buy/Sell Volume */}
        <Section title={<span>📊 {t("Taker Buy/Sell Volume")}</span>}>
          <BarChart data={takerBars} colors={["#22c55e", "#ef4444"]} labels={[t("Buy"), t("Sell")]} height={80} />
          {latestTaker ? (
            <div className="mt-1 text-[10px] text-muted">
              {t("Buy")}: ${fmt(latestTaker.buyVolume)} / {t("Sell")}: ${fmt(latestTaker.sellVolume)}
            </div>
          ) : null}
        </Section>

        {/* Order Book Depth */}
        <Section title={<span>📚 {t("Order Book Depth")}</span>}>
          <BarChart data={obBars} colors={["#22c55e", "#ef4444"]} labels={[t("Bid"), t("Ask")]} height={80} />
          {latestOb ? (
            <div className="mt-1 text-[10px] text-muted">
              {t("Bid")}: {fmt(latestOb.bidAmount)} BTC / {t("Ask")}: {fmt(latestOb.askAmount)} BTC
            </div>
          ) : null}
        </Section>
      </div>

      {/* ── Support / Resistance from Order Book ── */}
      <Section title={<span>🎯 {t("Support & Resistance Signals")}</span>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-good/30 p-3" style={{ background: "rgb(34 197 94 / 0.06)" }}>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-good">{t("Support (Bid Heavy)")}</div>
            <div className="mt-1 text-sm">
              {analysis.orderBookBias != null && analysis.orderBookBias > 0
                ? <span>{t("Order book shows")} <strong className="text-good">{(analysis.orderBookBias * 100).toFixed(1)}%</strong> {t("bid dominance — buyers are placing larger orders below current price")}</span>
                : <span className="text-muted">{t("No significant bid support detected")}</span>}
            </div>
          </div>
          <div className="rounded-xl border border-bad/30 p-3" style={{ background: "rgb(239 68 68 / 0.06)" }}>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-bad">{t("Resistance (Ask Heavy)")}</div>
            <div className="mt-1 text-sm">
              {analysis.orderBookBias != null && analysis.orderBookBias < 0
                ? <span>{t("Order book shows")} <strong className="text-bad">{(Math.abs(analysis.orderBookBias) * 100).toFixed(1)}%</strong> {t("ask dominance — sellers are stacking orders above current price")}</span>
                : <span className="text-muted">{t("No significant ask resistance detected")}</span>}
            </div>
          </div>
        </div>
      </Section>

      {/* ── Footer ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted">
        <span>{t("Data source: Binance Futures (free, no API key)")} · {t("Updated")} {updatedAt}</span>
        {isDemo ? <span className="rounded-md bg-bad/15 px-2 py-0.5 text-[10px] font-semibold text-bad">SYNTHETIC DATA</span> : null}
        <span>4h {t("interval")} · {t("Free tier endpoints")}</span>
      </div>
    </div>
  );
}
