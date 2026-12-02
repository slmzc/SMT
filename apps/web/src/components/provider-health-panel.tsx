import type { HealthStatus, ProviderHealthReport } from "@smia/shared";
import { Badge } from "./ui";
import { T } from "@/components/t";

const TONE: Record<HealthStatus, "good" | "warn" | "bad" | "neutral" | "info"> = { ok: "good", degraded: "warn", down: "bad", idle: "info", disabled: "neutral", unavailable: "warn" };
const TEXT: Record<HealthStatus, string> = { ok: "OK", degraded: "Degraded", down: "Down", idle: "Not yet called", disabled: "Disabled", unavailable: "Unavailable" };

/** SMR-M1 provider health panel: selection, adapters, call/error accounting, daily budget and request limits. No secrets are shown. */
export function ProviderHealthPanel({ report }: { report: ProviderHealthReport }) {
  const b = report.budget;
  const pct = b.usedToday === null ? null : Math.min(100, Math.round((b.usedToday / Math.max(1, b.dailyCap)) * 100));
  return (
    <section className="card card-pad" aria-labelledby="prov-h">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="prov-h" className="text-sm font-semibold">Provider health <span className="font-normal text-muted"><T s={"· status since server start, budget, limits"} /></span></h2>
        <Badge tone={report.overall === "ok" ? "good" : "warn"}>{report.overall === "ok" ? <T s={"No problems seen"} /> : <T s={"Attention needed"} />}</Badge>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-muted">
            <tr><th className="py-1 pr-3"><T s={"Capability"} /></th><th className="pr-3"><T s={"Setting"} /></th><th className="pr-3"><T s={"Adapter"} /></th><th className="pr-3"><T s={"Status"} /></th><th className="pr-3"><T s={"Calls / errors"} /></th><th className="pr-3"><T s={"Cache hits"} /></th><th><T s={"Last error"} /></th></tr>
          </thead>
          <tbody>
            {report.capabilities.map((c) => {
              const calls = c.stats.reduce((n, s) => n + s.requests, 0);
              const errs = c.stats.reduce((n, s) => n + s.errors, 0);
              const hits = c.stats.reduce((n, s) => n + s.cacheHits, 0);
              const lastError = c.stats.filter((s) => s.lastError).sort((a, z) => String(z.lastErrorAt).localeCompare(String(a.lastErrorAt)))[0];
              return (
                <tr key={c.key} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3 font-medium">{c.label}</td>
                  <td className="pr-3"><code>{c.selected}</code></td>
                  <td className="pr-3">{c.adapters.length ? c.adapters.join(" + ") : "—"}</td>
                  <td className="pr-3"><Badge tone={TONE[c.status]} title={c.detail}>{TEXT[c.status]}</Badge><div className="mt-0.5 text-muted">{c.detail}</div></td>
                  <td className="pr-3 tabular-nums">{calls} / {errs}</td>
                  <td className="pr-3 tabular-nums">{hits}</td>
                  <td className="text-muted">{lastError?.lastError ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div><dt className="text-muted"><T s={"Daily API budget (resets 05:30 am)"} /></dt><dd className="font-medium tabular-nums">{b.usedToday === null ? "unavailable" : `${b.usedToday} / ${b.dailyCap}`}{pct !== null ? ` (${pct}%)` : ""}</dd></div>
        <div><dt className="text-muted"><T s={"Automation share"} /></dt><dd className="font-medium tabular-nums">{b.automationShare}% of cap</dd></div>
        <div><dt className="text-muted"><T s={"Request limit / timeout"} /></dt><dd className="font-medium tabular-nums">{report.limits.maxRequestsPerMinute}/min · {report.limits.timeoutMs} ms</dd></div>
        <div><dt className="text-muted"><T s={"Cache"} /></dt><dd className="font-medium tabular-nums">{report.limits.cacheEntries} / {report.limits.cacheMaxEntries} entries · TTL {report.limits.cacheTtlSeconds}s</dd></div>
      </dl>
      <p className="mt-2 text-xs text-muted">Counts are per server process and reset on restart; the daily budget is stored in the database. “Not yet called” means health is unknown, not healthy. Limits are set with <code>SMR_*</code> environment variables (never in the browser).</p>
    </section>
  );
}
