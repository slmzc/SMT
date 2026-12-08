"use client";

import { useState } from "react";
import { useT } from "@/components/lang";
import { ActionForm } from "@/components/action-form";
import { Badge, Stat, EmptyState } from "@/components/ui";
import { CHAINS, CHAIN_NAMES } from "@smia/shared";
import { addPoolWatchAction, removePoolWatchAction, togglePoolWatchAction, acknowledgeAlertAction } from "@/app/pools/actions";
import type { PoolWatch, PoolDiscovery, PoolEvent, PoolAlert, PoolMonitorStatus } from "@/lib/supabase-pools";

// ── Types ──

export interface PoolDashboardProps {
  watches: PoolWatch[];
  discoveries: PoolDiscovery[];
  events: PoolEvent[];
  alerts: PoolAlert[];
  monitorStatus: PoolMonitorStatus[];
  stats: { watches: number; pools: number; events: number; alerts: number; unackAlerts: number };
  isDemo: boolean;
}

// ── Helpers ──

type Tab = "overview" | "watches" | "alerts" | "events" | "discoveries";

function shortenAddr(a: string | null): string {
  if (!a) return "—";
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "<1m";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

function severityTone(sev: string): "bad" | "warn" | "neutral" | "good" {
  if (sev === "critical") return "bad";
  if (sev === "high") return "bad";
  if (sev === "medium") return "warn";
  return "neutral";
}

function fmt$(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function pct(n: number | null | undefined): string {
  if (n == null) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

const CHAIN_COLORS: Record<string, string> = {
  ethereum: "bg-blue-500", base: "bg-blue-400", bnb: "bg-yellow-500", polygon: "bg-purple-500",
  arbitrum: "bg-blue-600", optimism: "bg-red-500", avalanche: "bg-red-600", scroll: "bg-amber-500",
  linea: "bg-sky-500", zksync: "bg-indigo-500", gnosis: "bg-emerald-600", mantle: "bg-slate-500",
  sonic: "bg-violet-500", celo: "bg-lime-500", cronos: "bg-blue-800", sei: "bg-rose-500",
  metis: "bg-cyan-500", mode: "bg-lime-400", berachain: "bg-violet-600", ronin: "bg-blue-500",
  boba: "bg-lime-300", opbnb: "bg-yellow-400", worldchain: "bg-slate-700", unichain: "bg-pink-500",
  apechain: "bg-blue-600", astar: "bg-blue-500", kaia: "bg-lime-500", zetachain: "bg-emerald-700",
  xlayer: "bg-slate-600", soneium: "bg-orange-500", abstract: "bg-blue-600", bob: "bg-orange-400",
  frax: "bg-slate-800", flow: "bg-green-400", hyperliquid: "bg-green-500", lens: "bg-green-800",
  monad: "bg-purple-400", megaeth: "bg-orange-600", ink: "bg-violet-600", zora: "bg-slate-700",
  solana: "bg-purple-600",
};

function ChainBadge({ chain }: { chain: string }) {
  const bg = CHAIN_COLORS[chain] ?? "bg-muted";
  return <span className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded ${bg} text-white`}>{chain}</span>;
}

// ── Monitor Status Bar ──

function MonitorBar({ status, t }: { status: PoolMonitorStatus[]; t: (s: string) => string }) {
  const latest = status[0];
  if (!latest) {
    return (
      <div className="rounded-lg border border-dashed border-muted p-3 text-sm text-muted">
        {t("Pool monitor script not connected. Run the Python script on your computer to start monitoring.")}
      </div>
    );
  }
  const alive = Date.now() - new Date(latest.last_heartbeat).getTime() < 120_000;
  return (
    <div className={`rounded-lg border p-3 flex flex-wrap items-center gap-4 text-sm ${alive ? "border-good/30 bg-good/5" : "border-bad/30 bg-bad/5"}`}>
      <span className="flex items-center gap-1.5">
        <span className={`inline-block w-2 h-2 rounded-full ${alive ? "bg-good animate-pulse" : "bg-bad"}`} />
        <span className="font-medium">{alive ? t("Monitor Online") : t("Monitor Offline")}</span>
      </span>
      <span className="text-muted">{t("Instance")}: {latest.instance_id.slice(0, 12)}</span>
      <span className="text-muted">{t("Heartbeat")}: {timeAgo(latest.last_heartbeat)} {t("ago")}</span>
      <span className="text-muted">{t("Pools")}: {latest.pools_watched}</span>
      <span className="text-muted">{t("Events")}: {latest.events_found}</span>
      <span className="text-muted">{t("Alerts")}: {latest.alerts_raised}</span>
      {latest.error_message && <span className="text-bad text-xs">{latest.error_message}</span>}
    </div>
  );
}

// ── Add Watch Form ──

function AddWatchForm({ t }: { t: (s: string) => string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return <button onClick={() => setOpen(true)} className="btn btn-sm btn-primary">+ {t("Add Watch")}</button>;
  }
  return (
    <div className="rounded-lg border border-muted p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm">{t("Add Token Watch")}</h3>
        <button onClick={() => setOpen(false)} className="text-muted hover:text-fg text-xs">✕</button>
      </div>
      <ActionForm action={addPoolWatchAction} resetOnSuccess className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-muted">{t("Chain")}</label>
            <select name="chain" required className="w-full bg-card border border-muted rounded px-2 py-1.5 text-sm">
              {CHAINS.filter(c => c !== "solana").map(c => (
                <option key={c} value={c}>{CHAIN_NAMES[c]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted">{t("Token Symbol")}</label>
            <input name="symbol" placeholder="PEPE" className="w-full bg-card border border-muted rounded px-2 py-1.5 text-sm" />
          </div>
        </div>
        <div>
          <label className="text-xs text-muted">{t("Token Contract Address")}</label>
          <input name="address" required placeholder="0x…" className="w-full bg-card border border-muted rounded px-2 py-1.5 text-sm font-mono text-xs" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-muted">{t("Token Name")}</label>
            <input name="name" placeholder="Pepe" className="w-full bg-card border border-muted rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="text-xs text-muted">{t("Notes")}</label>
            <input name="notes" placeholder={t("Optional notes")} className="w-full bg-card border border-muted rounded px-2 py-1.5 text-sm" />
          </div>
        </div>
        <button type="submit" className="btn btn-sm btn-primary w-full">{t("Add Watch")}</button>
      </ActionForm>
    </div>
  );
}

// ── Overview Tab ──

function OverviewTab({ stats, alerts, discoveries, t }: { stats: PoolDashboardProps["stats"]; alerts: PoolAlert[]; discoveries: PoolDiscovery[]; t: (s: string) => string }) {
  const unackAlerts = alerts.filter(a => !a.acknowledged);
  const critAlerts = unackAlerts.filter(a => a.severity === "critical" || a.severity === "high");
  return (
    <div className="space-y-4">
      {/* Stats grid */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label={t("Active Watches")} value={stats.watches} />
        <Stat label={t("Pools Found")} value={stats.pools} />
        <Stat label={t("Events Detected")} value={stats.events} />
        <Stat label={t("Total Alerts")} value={stats.alerts} />
        <Stat label={t("Unread Alerts")} value={<span className={stats.unackAlerts > 0 ? "text-bad" : ""}>{stats.unackAlerts}</span>} />
      </div>

      {/* Critical alerts */}
      {critAlerts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-bad">🚨 {t("Critical Alerts")}</h3>
          {critAlerts.slice(0, 5).map(a => <AlertCard key={a.id} alert={a} t={t} />)}
        </div>
      )}

      {/* Top pools by TVL */}
      {discoveries.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t("Top Pools by TVL")}</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-muted border-b border-muted">
                <th className="text-left py-1 pr-2">{t("Chain")}</th>
                <th className="text-left py-1 pr-2">{t("DEX")}</th>
                <th className="text-left py-1 pr-2">{t("Pair")}</th>
                <th className="text-right py-1 pr-2">{t("TVL")}</th>
                <th className="text-right py-1 pr-2">{t("Price")}</th>
                <th className="text-right py-1">{t("Deviation")}</th>
              </tr></thead>
              <tbody>
                {discoveries.slice(0, 10).map(d => (
                  <tr key={d.id} className="border-b border-muted/30 hover:bg-muted/5">
                    <td className="py-1.5 pr-2"><ChainBadge chain={d.chain} /></td>
                    <td className="py-1.5 pr-2 text-xs">{d.dex_name}</td>
                    <td className="py-1.5 pr-2 font-mono text-xs">{d.pair_symbol ?? shortenAddr(d.pair_token)}</td>
                    <td className="py-1.5 pr-2 text-right font-mono">{fmt$(d.tvl_usd)}</td>
                    <td className="py-1.5 pr-2 text-right font-mono text-xs">{d.price != null ? d.price.toPrecision(4) : "—"}</td>
                    <td className={`py-1.5 text-right font-mono text-xs ${(d.price_deviation_pct ?? 0) > 5 ? "text-bad" : (d.price_deviation_pct ?? 0) < -5 ? "text-good" : ""}`}>
                      {pct(d.price_deviation_pct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Alert Card ──

function AlertCard({ alert: a, t }: { alert: PoolAlert; t: (s: string) => string }) {
  const isFlash = a.alert_type === "flash_crash";
  return (
    <div className={`rounded-lg border p-3 space-y-2 ${a.acknowledged ? "border-muted/30 opacity-60" : "border-bad/30 bg-bad/5"}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge tone={severityTone(a.severity)}>{a.severity.toUpperCase()}</Badge>
          <Badge tone="neutral">{a.alert_type.replace(/_/g, " ")}</Badge>
          <ChainBadge chain={a.chain} />
          <span className="font-mono text-xs">{shortenAddr(a.token_address)}</span>
          {a.pool_address && <span className="text-muted text-xs">Pool: {shortenAddr(a.pool_address)}</span>}
        </div>
        <span className="text-xs text-muted">{timeAgo(a.detected_at)} {t("ago")}</span>
      </div>

      {isFlash && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          <div><span className="text-muted">{t("Price Before")}:</span> <span className="font-mono">{a.price_before?.toPrecision(4)}</span></div>
          <div><span className="text-muted">{t("Price Low")}:</span> <span className="font-mono text-bad">{a.price_low?.toPrecision(4)}</span></div>
          <div><span className="text-muted">{t("Price After")}:</span> <span className="font-mono">{a.price_after?.toPrecision(4)}</span></div>
          <div><span className="text-muted">{t("Crash")}:</span> <span className="font-mono text-bad">{pct(a.crash_pct)}</span></div>
          {a.recovery_time_s != null && <div><span className="text-muted">{t("Recovery")}:</span> <span className="font-mono">{a.recovery_time_s}s</span></div>}
          {a.tvl_before != null && <div><span className="text-muted">{t("TVL Before")}:</span> <span className="font-mono">{fmt$(a.tvl_before)}</span></div>}
          {a.tvl_during != null && <div><span className="text-muted">{t("TVL During")}:</span> <span className="font-mono text-bad">{fmt$(a.tvl_during)}</span></div>}
        </div>
      )}

      {a.beneficiary && a.beneficiary.length > 0 && (
        <div className="text-xs">
          <span className="text-muted">{t("Beneficiary")}:</span>{" "}
          {a.beneficiary.map((b, i) => <span key={i} className="font-mono text-warn mr-1">{shortenAddr(b)}</span>)}
        </div>
      )}

      {!a.acknowledged && (
        <ActionForm action={acknowledgeAlertAction} quiet>
          <input type="hidden" name="id" value={a.id} />
          <button type="submit" className="text-xs text-muted hover:text-fg underline">{t("Acknowledge")}</button>
        </ActionForm>
      )}
    </div>
  );
}

// ── Watches Tab ──

function WatchesTab({ watches, discoveries, isDemo, t }: { watches: PoolWatch[]; discoveries: PoolDiscovery[]; isDemo: boolean; t: (s: string) => string }) {
  return (
    <div className="space-y-4">
      {!isDemo && <AddWatchForm t={t} />}

      {watches.length === 0 ? (
        <EmptyState title={t("No token watches")}>
          <p className="text-sm text-muted">{t("Add a token to start monitoring its pools across DEXes.")}</p>
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {watches.map(w => {
            const pools = discoveries.filter(d => d.watch_id === w.id);
            return (
              <div key={w.id} className="rounded-lg border border-muted p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ChainBadge chain={w.chain} />
                    <span className="font-semibold text-sm">{w.token_symbol ?? shortenAddr(w.token_address)}</span>
                    {w.token_name && <span className="text-muted text-xs">({w.token_name})</span>}
                    {!w.active && <Badge tone="neutral">paused</Badge>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted">{pools.length} {t("pools")}</span>
                    {!isDemo && (
                      <>
                        <ActionForm action={togglePoolWatchAction} quiet>
                          <input type="hidden" name="id" value={w.id} />
                          <input type="hidden" name="active" value={w.active ? "false" : "true"} />
                          <button type="submit" className="text-xs text-muted hover:text-fg">{w.active ? "⏸" : "▶"}</button>
                        </ActionForm>
                        <ActionForm action={removePoolWatchAction} quiet>
                          <input type="hidden" name="id" value={w.id} />
                          <button type="submit" className="text-xs text-bad hover:text-bad/80">✕</button>
                        </ActionForm>
                      </>
                    )}
                  </div>
                </div>
                <div className="font-mono text-xs text-muted">{w.token_address}</div>
                {w.notes && <div className="text-xs text-muted italic">{w.notes}</div>}

                {/* Pool list */}
                {pools.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="text-muted border-b border-muted/30">
                        <th className="text-left py-1 pr-2">{t("DEX")}</th>
                        <th className="text-left py-1 pr-2">{t("Pair")}</th>
                        <th className="text-left py-1 pr-2">{t("Type")}</th>
                        <th className="text-right py-1 pr-2">{t("TVL")}</th>
                        <th className="text-right py-1 pr-2">{t("Price")}</th>
                        <th className="text-right py-1">{t("Dev %")}</th>
                      </tr></thead>
                      <tbody>
                        {pools.map(p => (
                          <tr key={p.id} className="border-b border-muted/20 hover:bg-muted/5">
                            <td className="py-1 pr-2">{p.dex_name} {p.is_main_pool && <span title="Main pool">★</span>}</td>
                            <td className="py-1 pr-2 font-mono">{p.pair_symbol ?? shortenAddr(p.pair_token)}</td>
                            <td className="py-1 pr-2">{p.pool_type}{p.fee_tier != null ? ` (${(p.fee_tier * 100).toFixed(2)}%)` : ""}</td>
                            <td className="py-1 pr-2 text-right font-mono">{fmt$(p.tvl_usd)}</td>
                            <td className="py-1 pr-2 text-right font-mono">{p.price != null ? p.price.toPrecision(4) : "—"}</td>
                            <td className={`py-1 text-right font-mono ${Math.abs(p.price_deviation_pct ?? 0) > 5 ? "text-warn" : ""}`}>{pct(p.price_deviation_pct)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Events Tab ──

function EventsTab({ events, t }: { events: PoolEvent[]; t: (s: string) => string }) {
  if (events.length === 0) return <EmptyState title={t("No events yet")}><p className="text-sm text-muted">{t("Events will appear when the monitor detects liquidity changes.")}</p></EmptyState>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-muted border-b border-muted">
          <th className="text-left py-1 pr-2">{t("Time")}</th>
          <th className="text-left py-1 pr-2">{t("Type")}</th>
          <th className="text-left py-1 pr-2">{t("Actor")}</th>
          <th className="text-right py-1 pr-2">{t("TVL Change")}</th>
          <th className="text-right py-1 pr-2">{t("Price Before")}</th>
          <th className="text-right py-1">{t("Price After")}</th>
        </tr></thead>
        <tbody>
          {events.map(ev => (
            <tr key={ev.id} className="border-b border-muted/30 hover:bg-muted/5">
              <td className="py-1.5 pr-2 text-xs text-muted">{timeAgo(ev.detected_at)} {t("ago")}</td>
              <td className="py-1.5 pr-2 text-xs"><Badge tone={ev.event_type === "tvl_drop" ? "warn" : "neutral"}>{ev.event_type.replace(/_/g, " ")}</Badge></td>
              <td className="py-1.5 pr-2 font-mono text-xs">{shortenAddr(ev.actor_address)}</td>
              <td className={`py-1.5 pr-2 text-right font-mono text-xs ${(ev.tvl_change_pct ?? 0) < -20 ? "text-bad" : (ev.tvl_change_pct ?? 0) < 0 ? "text-warn" : ""}`}>{pct(ev.tvl_change_pct)}</td>
              <td className="py-1.5 pr-2 text-right font-mono text-xs">{ev.price_before?.toPrecision(4) ?? "—"}</td>
              <td className="py-1.5 text-right font-mono text-xs">{ev.price_after?.toPrecision(4) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Alerts Tab ──

function AlertsTab({ alerts, t }: { alerts: PoolAlert[]; t: (s: string) => string }) {
  if (alerts.length === 0) return <EmptyState title={t("No alerts")}><p className="text-sm text-muted">{t("Alerts will appear when flash crashes or price anomalies are detected.")}</p></EmptyState>;
  return <div className="space-y-3">{alerts.map(a => <AlertCard key={a.id} alert={a} t={t} />)}</div>;
}

// ── Discoveries Tab ──

function DiscoveriesTab({ discoveries, t }: { discoveries: PoolDiscovery[]; t: (s: string) => string }) {
  if (discoveries.length === 0) return <EmptyState title={t("No pools discovered")}><p className="text-sm text-muted">{t("Pools will appear as the monitor scans DEX factory contracts.")}</p></EmptyState>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-muted border-b border-muted">
          <th className="text-left py-1 pr-2">{t("Chain")}</th>
          <th className="text-left py-1 pr-2">{t("DEX")}</th>
          <th className="text-left py-1 pr-2">{t("Pool")}</th>
          <th className="text-left py-1 pr-2">{t("Pair")}</th>
          <th className="text-left py-1 pr-2">{t("Type")}</th>
          <th className="text-right py-1 pr-2">{t("TVL")}</th>
          <th className="text-right py-1 pr-2">{t("Price")}</th>
          <th className="text-right py-1 pr-2">{t("Dev %")}</th>
          <th className="text-right py-1">{t("Found")}</th>
        </tr></thead>
        <tbody>
          {discoveries.map(d => (
            <tr key={d.id} className="border-b border-muted/30 hover:bg-muted/5">
              <td className="py-1.5 pr-2"><ChainBadge chain={d.chain} /></td>
              <td className="py-1.5 pr-2 text-xs">{d.dex_name}</td>
              <td className="py-1.5 pr-2 font-mono text-xs">{shortenAddr(d.pool_address)}{d.is_main_pool && " ★"}</td>
              <td className="py-1.5 pr-2 font-mono text-xs">{d.pair_symbol ?? shortenAddr(d.pair_token)}</td>
              <td className="py-1.5 pr-2 text-xs">{d.pool_type}</td>
              <td className="py-1.5 pr-2 text-right font-mono">{fmt$(d.tvl_usd)}</td>
              <td className="py-1.5 pr-2 text-right font-mono text-xs">{d.price != null ? d.price.toPrecision(4) : "—"}</td>
              <td className={`py-1.5 pr-2 text-right font-mono text-xs ${Math.abs(d.price_deviation_pct ?? 0) > 5 ? "text-warn" : ""}`}>{pct(d.price_deviation_pct)}</td>
              <td className="py-1.5 text-right text-xs text-muted">{timeAgo(d.discovered_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Main Dashboard ──

export function PoolDashboard(props: PoolDashboardProps) {
  const t = useT();
  const [tab, setTab] = useState<Tab>("overview");

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "overview", label: t("Overview") },
    { key: "watches", label: t("Watches"), count: props.watches.length },
    { key: "alerts", label: t("Alerts"), count: props.stats.unackAlerts },
    { key: "events", label: t("Events"), count: props.events.length },
    { key: "discoveries", label: t("Pools"), count: props.discoveries.length },
  ];

  return (
    <div className="space-y-4">
      {/* Monitor status bar */}
      <MonitorBar status={props.monitorStatus} t={t} />

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-muted pb-px">
        {tabs.map(tb => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={`px-3 py-1.5 text-sm whitespace-nowrap border-b-2 transition-colors ${tab === tb.key ? "border-accent text-fg font-medium" : "border-transparent text-muted hover:text-fg"}`}
          >
            {tb.label}
            {tb.count != null && tb.count > 0 && (
              <span className={`ml-1 text-xs px-1 rounded-full ${tb.key === "alerts" && tb.count > 0 ? "bg-bad/20 text-bad" : "bg-muted/20 text-muted"}`}>{tb.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "overview" && <OverviewTab stats={props.stats} alerts={props.alerts} discoveries={props.discoveries} t={t} />}
      {tab === "watches" && <WatchesTab watches={props.watches} discoveries={props.discoveries} isDemo={props.isDemo} t={t} />}
      {tab === "alerts" && <AlertsTab alerts={props.alerts} t={t} />}
      {tab === "events" && <EventsTab events={props.events} t={t} />}
      {tab === "discoveries" && <DiscoveriesTab discoveries={props.discoveries} t={t} />}

      {/* Demo banner */}
      {props.isDemo && (
        <div className="text-center text-xs text-muted py-2 border-t border-muted/30">
          {t("Showing synthetic demo data. Connect Supabase and run the Python monitor for live data.")}
        </div>
      )}
    </div>
  );
}
