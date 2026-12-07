import type { Metadata } from "next";
import Link from "next/link";
import {
  DEFAULT_CONSENSUS_CONFIG, DEFAULT_LIFECYCLE_CONFIG, SETTING_DEFS, SETTING_GROUPS,
  earlyBuyerSettingsSchema, extractionLimitsSchema,
} from "@smia/shared";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { monitorConfigFromEnv } from "@/lib/monitor-env";
import { getAppSettingsRepository, getConfig } from "@/lib/repository";
import { getSettingValues } from "@/lib/runtime-settings";
import { earlyBuyerSettingsFromEnv, extractionLimitsFromEnv } from "@/lib/token-extraction";
import { ALERTS_KEY } from "@/lib/alerts";
import { telegramReady } from "@/lib/telegram";
import { SettingsForm } from "@/components/settings-form";
import { saveSettingsAction } from "./actions";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const NOTES: Record<string, string> = {
  budget: "Applies to every provider request from this app. Automation (scheduled work) can use only its share; the rest stays free for manual use.",
  scheduler: "Job intervals, quotas and pause are on the Jobs page.",
  monitor: "Elite must be polled at least as often as Qualified. Monitoring is started and paused on the Live Activity page.",
  extraction: "Used by the next extraction run. Buyers already stored are re-ranked with the new bounds when their token is extracted again.",
  lifecycle: "Used the next time a wallet is re-evaluated. Existing tiers do not change until then.",
  consensus: "Used the next time signals are recalculated.",
  perps: "Used by the next Top position holders check. Public Hyperliquid data; no key. Positions are read at each check, so changes between two checks are not seen.",
  bitcoin: "Used by the next Bitcoin check. Public block explorer data (mempool.space); no key. Amounts are in BTC.",
  alerts: "Used when alerts are ON. Switch them on or off on the Alerts page.",
  providers: "Outside services asked for market data. DexScreener is asked first; the others only for what is missing. Saved results stay when a service is switched off.",
};

export default async function SettingsPage() {
  const cfg = getConfig();
  const values = await getSettingValues();
  const history = await (await getAppSettingsRepository()).history(15).catch(() => null);
  const monitor = monitorConfigFromEnv();
  const buyers = earlyBuyerSettingsSchema.parse(earlyBuyerSettingsFromEnv());
  const limits = extractionLimitsSchema.parse(extractionLimitsFromEnv());
  const defaults: Record<string, number | null> = {
    dailyApiCap: cfg.dailyApiCap, automationShare: cfg.automationShare, candidateMaxPages: cfg.candidateMaxPages,
    maintenanceStartHour: null, maintenanceEndHour: null, jobMaxFailures: 5,
    monitorPriorityMinutes: monitor.intervalMinutes.priority, monitorStandardMinutes: monitor.intervalMinutes.standard,
    monitorLowMinutes: monitor.intervalMinutes.low, monitorLowTier: monitor.lowTierEnabled ? 1 : 0, monitorMaxWallets: monitor.maxWalletsPerRun,
    earlyBuyerTopN: buyers.topN, earlyBuyerWindowMinutes: buyers.windowMinutes ?? 0, extractionMaxPagesTotal: limits.maxPagesTotal,
    emergingScore: DEFAULT_LIFECYCLE_CONFIG.promote.emerging, qualifiedScore: DEFAULT_LIFECYCLE_CONFIG.promote.qualified,
    eliteScore: DEFAULT_LIFECYCLE_CONFIG.promote.elite, hysteresis: DEFAULT_LIFECYCLE_CONFIG.hysteresis,
    qualifiedConfidence: DEFAULT_LIFECYCLE_CONFIG.minConfidence.qualified, eliteConfidence: DEFAULT_LIFECYCLE_CONFIG.minConfidence.elite,
    consensusWindowMinutes: DEFAULT_CONSENSUS_CONFIG.windowMinutes, consensusCooldownMinutes: DEFAULT_CONSENSUS_CONFIG.cooldownMinutes,
    consensusMinGroups: DEFAULT_CONSENSUS_CONFIG.minGroups,
    useDexScreener: 1, useGeckoTerminal: 1, useAlchemyPrices: 1, useGoPlus: 1, autoLoadReads: 1, holdersShown: 10, buyersShown: 20, perpTraders: 30, perpMinAccount: 250000, perpMinPosition: 50000, perpMinChangePct: 10, btcAlertMinBtc: 10, perpAutoMinutes: 5, btcAutoMinutes: 5, btcBigTxBtc: 1,
    alertMinBuyers: 2, alertMinSellers: 1, alertSkipBots: 1,
  };
  const secrets: [string, boolean][] = [
    ["Database URL and service key", Boolean(cfg.supabaseUrl && cfg.supabaseKey)],
    ["HELIUS_API_KEY", Boolean(cfg.heliusKey)],
    ["ALCHEMY_API_KEY_ETH (Ethereum)", Boolean(cfg.alchemyKeys.ethereum)],
    ["ALCHEMY_API_KEY_BASE (Base)", Boolean(cfg.alchemyKeys.base)],
    ["ALCHEMY_API_KEY_BNB (BNB Smart Chain)", Boolean(cfg.alchemyKeys.bnb)],
    ["ALCHEMY_API_KEY_ROBINHOOD (Robinhood Chain)", Boolean(cfg.alchemyKeys.robinhood)],
    ["SMIA_CRON_SECRET (scheduled endpoints)", Boolean(cfg.cronSecret)],
    ["SMIA_ACCESS_PASSWORD", cfg.hasAccessPassword],
    ["Telegram bot token and chat id (alerts)", telegramReady()],
  ];
  const label = (key: string) => (key === ALERTS_KEY ? "Telegram alerts (1 = on)" : SETTING_DEFS.find((d) => d.key === key)?.label ?? key);

  return (
    <>
      <PageHeader
        title={<T s={"Settings"} />}
        subtitle={<T s={"Limits and thresholds the app reads while running. A blank field uses the default shown in grey. Every change is recorded."} />}
        actions={
          <>
            <Link href="/queue" className="btn"><T s={"Jobs"} /></Link>
            <Link href="/radar/settings" className="btn"><T s={"Discovery & token rules"} /></Link>
          </>
        }
      />
      <div className="space-y-4">
        {cfg.mode === "demo" ? <Notice tone="warn" title={<T s={"Demo mode"} />}><T s={"Settings are kept in memory and are lost on restart."} /></Notice> : null}

        {SETTING_GROUPS.map((g) => (
          <section key={g.id} id={g.id} className="card card-pad space-y-3">
            <div>
              <h2 className="text-base font-semibold">{g.title}</h2>
              <p className="text-sm text-muted">{NOTES[g.id]}</p>
            </div>
            <SettingsForm groupId={g.id} groupTitle={g.title} saveSettingsAction={saveSettingsAction}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {SETTING_DEFS.filter((d) => d.group === g.id).map((d) => (
                  <label key={d.key} className="block text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      {d.label} {values[d.key] !== undefined ? <Badge tone="accent"><T s={"changed"} /></Badge> : null}
                    </span>
                    <input
                      className="input mt-1 w-full" type="number" name={d.key} min={d.min} max={d.max} step={d.step ?? 1}
                      defaultValue={values[d.key] ?? ""} key={`${d.key}:${values[d.key] ?? ""}`}
                      placeholder={defaults[d.key] === null ? "not set" : String(defaults[d.key])}
                    />
                    {d.hint ? <span className="mt-0.5 block text-xs text-muted">{d.hint}</span> : null}
                  </label>
                ))}
              </div>
            </SettingsForm>
          </section>
        ))}

        <section className="card card-pad space-y-2">
          <h2 className="text-base font-semibold"><T s={"Keys and secrets"} /></h2>
          <p className="text-sm text-muted"><T s={"Set only as server environment variables. Their values are never shown, stored here or editable from the browser."} /></p>
          <ul className="space-y-1 text-sm">
            {secrets.map(([name, set]) => (
              <li key={name} className="flex flex-wrap items-center gap-2"><Badge tone={set ? "good" : "warn"}>{set ? "configured" : "not set"}</Badge> {name}</li>
            ))}
          </ul>
        </section>

        <section className="card card-pad space-y-2 text-sm">
          <h2 className="text-base font-semibold"><T s={"Set elsewhere"} /></h2>
          <ul className="list-disc space-y-1 pl-5 text-muted">
            <li><Link className="underline" href="/radar/settings"><T s={"Discovery sources, wallet and token qualification rules, token targets, seed import"} /></Link></li>
            <li><Link className="underline" href="/wallets"><T s={"Excluding a wallet"} /></Link> (wallet page, change status)</li>
            <li><Link className="underline" href="/providers"><T s={"Provider health and today's usage"} /></Link></li>
            <li>There is no per-chain switch. Telegram alerts are switched on or off on the <Link className="underline" href="/alerts"><T s={"Alerts page"} /></Link>.</li>
          </ul>
        </section>

        <section className="space-y-3" id="ai">
          <h2 className="text-base font-semibold"><T s={"AI Features"} /></h2>
          <p className="text-sm text-muted"><T s={"AI-powered analysis requires an external LLM provider. Configure these environment variables:"} /></p>
          <div className="card card-pad space-y-2 text-sm">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div><span className="label">AI_ENABLED</span><p className="text-muted"><T s={"Set to true to enable AI features"} /></p></div>
              <div><span className="label">AI_PROVIDER</span><p className="text-muted"><T s={"openai, anthropic, or ollama"} /></p></div>
              <div><span className="label">AI_MODEL</span><p className="text-muted"><T s={"Model name (e.g. gpt-4o-mini)"} /></p></div>
              <div><span className="label">AI_BASE_URL</span><p className="text-muted"><T s={"Optional: custom endpoint for self-hosted"} /></p></div>
            </div>
            <p className="text-xs text-muted"><T s={"Also set OPENAI_API_KEY or ANTHROPIC_API_KEY depending on provider."} /></p>
          </div>
          <p className="text-xs text-muted"><T s={"Available: Wallet Analysis, Auto-Naming, Signal Commentary, Alert Summary"} /></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold"><T s={"Change history"} /></h2>
          {history === null ? (
            <Notice tone="warn" title={<T s={"History is not readable"} />}><T s={"Check that migration 0028 is applied."} /></Notice>
          ) : history.length === 0 ? (
            <div className="text-sm text-muted"><T s={"No changes yet."} /></div>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr><th className="p-2"><T s={"When"} /></th><th className="p-2">By</th><th className="p-2"><T s={"Change"} /></th></tr></thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-t border-line align-top">
                      <td className="p-2 whitespace-nowrap">{formatDateTime(h.createdAt)}</td>
                      <td className="p-2">{h.actor}</td>
                      <td className="p-2">{h.changes.map((c) => <div key={c.key}>{label(c.key)}: {c.from ?? "default"} → {c.to ?? "default"}</div>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
