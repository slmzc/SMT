import type { Metadata } from "next";
import Link from "next/link";
import { HORIZONS, SCORE_RULE, changePct, measuredScore, shortAddress, summarizeOutcomes, walletHitRates, type Horizon, type RadarSignal } from "@smia/shared";
import { TokenLabel } from "@/components/token-label";
import { Badge, Notice, PageHeader, Stat } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { SCORE_TEXT } from "@/lib/score-text";
import { getRepository, getSignalLogRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Signal results" };
export const dynamic = "force-dynamic";

const KEYS = Object.keys(HORIZONS) as Horizon[];
const money = (n: number | null) => (n === null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`);
const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(0)}%`;

function Result({ s, h }: { s: RadarSignal; h: Horizon }) {
  const o = s.outcomes[h];
  if (!o) return <span className="text-muted">{s.priceUsd === null ? "no price" : "waiting"}</span>;
  if (o.status !== "ok" || o.priceUsd === null || s.priceUsd === null) return <span className="text-muted" title="The price was not read in time, so it is left blank"><T s={"missed"} /></span>;
  const p = changePct(s.priceUsd, o.priceUsd);
  return <span className={p > 0 ? "text-good" : p < 0 ? "text-bad" : ""}>{signed(p)}</span>;
}

export default async function SignalResultsPage({ searchParams }: { searchParams?: Promise<{ h?: string }> }) {
  const asked = (await searchParams)?.h;
  const horizon: Horizon = asked && Object.hasOwn(HORIZONS, asked) ? (asked as Horizon) : "24h";
  const loaded = await getSignalLogRepository().then((r) => r.list(1000)).catch(() => null);
  const all = loaded ?? [];
  const buys = all.filter((s) => s.kind === "buy");
  const summary = summarizeOutcomes(buys, horizon);
  const rates = walletHitRates(buys, horizon).slice(0, 20);
  const base = summary.upShare === null ? null : summary.upShare / 100;
  const shown = all.slice(0, 60);
  const names = await getTokenNames(shown.map((s) => s.mint));
  const lookup = await (await getRepository()).lookupWallets("solana", rates.map((r) => r.address));

  return (
    <>
      <PageHeader title={<T s={"Signal results"} />} subtitle={<T s={"Every buy or sell the radar saw is recorded with its price at that moment, then the price is read again after 1 hour, 24 hours and 7 days."} />} />
      <div className="space-y-4">
        {loaded === null ? <Notice tone="warn" title={<T s={"Results cannot be read"} />}><T s={"Apply migration 0030 in Supabase."} /></Notice> : null}
        {all.some((s) => s.isSynthetic) ? <p className="text-xs font-medium text-bad"><T s={"Demo: these signals and prices are invented."} /></p> : null}
        <nav aria-label="Measured after" className="flex gap-1">
          {KEYS.map((h) => <Link key={h} scroll={false} href={`/backtesting?h=${h}`} aria-current={h === horizon ? "true" : undefined} className={`btn ${h === horizon ? "btn-primary" : ""}`}>after {h}</Link>)}
        </nav>
        <section aria-label="Buy signals" className="grid gap-3 sm:grid-cols-4">
          <Stat label={<T s={"Buy signals measured"} />} value={`${summary.measured} of ${summary.signals}`} />
          <Stat label={<T s={"Median change"} />} value={summary.medianPct === null ? "—" : signed(summary.medianPct)} />
          <Stat label={<T s={"Price was higher"} />} value={summary.upShare === null ? "—" : `${Math.round(summary.upShare)}%`} />
          <Stat label={<T s={"Doubled / halved"} />} value={`${summary.doubled} / ${summary.halved}`} />
        </section>
        <p className="text-xs text-muted">
          {summary.measured < 30 ? "Fewer than 30 measured signals: too few to conclude anything. " : ""}
          {summary.missed ? `${summary.missed} could not be read in time and are left out (tokens that vanished may be among them, which makes the figures look better than they are). ` : ""}
          Fees, slippage and the delay before you could act are not counted. Past results do not promise future ones.
        </p>

        <section className="space-y-2" aria-labelledby="w-h">
          <h2 id="w-h" className="text-base font-semibold">Wallets: how their buy signals went after {horizon}</h2>
          {rates.length === 0 ? <p className="text-sm text-muted"><T s={"Nothing measured yet."} /></p> : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-muted"><th className="th"><T s={"Wallet"} /></th><th className="th"><T s={"Higher"} /></th><th className="th"><T s={"Median change"} /></th><th className="th"><T s={"Reading"} /></th></tr></thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r.address} className="border-t border-line">
                      <td className="td"><Link className="font-mono underline" href={`/search?q=${r.address}`}>{lookup.get(r.address)?.displayLabel ?? shortAddress(r.address, 5, 5)}</Link></td>
                      <td className="td tabular-nums">{r.up} of {r.measured}</td>
                      <td className="td tabular-nums">{signed(r.medianPct)}</td>
                      <td className="td">{((s) => <Badge tone={s.verdict === "above" ? "good" : s.verdict === "below" ? "bad" : "neutral"} title={s.chancePct === null ? undefined : `Chance alone would do this ${s.chancePct.toFixed(1)}% of the time`}>{SCORE_TEXT[s.verdict]}</Badge>)(measuredScore(r.up, r.measured, base))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted">Each wallet is compared with the share of all buy signals that rose. At least {SCORE_RULE.minMeasured} measured tokens are needed. With many wallets listed, a few will pass by chance alone.</p>
        </section>

        <section className="space-y-2" aria-labelledby="s-h">
          <h2 id="s-h" className="text-base font-semibold"><T s={"Recorded signals"} /></h2>
          {shown.length === 0 ? <p className="text-sm text-muted"><T s={"None yet. They are recorded when followed wallets trade while something is checking."} /></p> : (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <thead><tr className="text-left text-muted"><th className="th"><T s={"Seen"} /></th><th className="th"><T s={"Signal"} /></th><th className="th"><T s={"Token"} /></th><th className="th"><T s={"Market cap then"} /></th>{KEYS.map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id} className="border-t border-line align-top">
                      <td className="td whitespace-nowrap text-xs">{formatDateTime(s.createdAt)}</td>
                      <td className="td whitespace-nowrap"><Badge tone={s.kind === "buy" ? "good" : "bad"}>{s.independent} {s.kind === "buy" ? "buying" : "selling"}</Badge></td>
                      <td className="td"><TokenLabel mint={s.mint} tokens={names} /></td>
                      <td className="td tabular-nums">{money(s.marketCapUsd)}</td>
                      {KEYS.map((h) => <td key={h} className="td tabular-nums"><Result s={s} h={h} /></td>)}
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
