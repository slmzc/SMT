import type { Metadata } from "next";
import {
  CHAINS, CHAIN_NAMES, FEED_HOURS, GECKO_NETWORK, MOMENTUM_WARNINGS, exploreHref, priceChange, shortAddress,
  type Chain, type Detection,
} from "@smia/shared";
import { ChainMark, ChainTag } from "@/components/chain-tag";
import { CopyButton } from "@/components/copy-button";
import { LiveRefresh } from "@/components/live-refresh";
import { T } from "@/components/t";
import { TokenIcon } from "@/components/token-icon";
import { TrendNotify } from "@/components/trend-notify";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { scanChain, type Judged } from "@/lib/trending";

export const metadata: Metadata = { title: "Trending" };
export const dynamic = "force-dynamic";

const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 3 }).format(n)}`);
const pct = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}%`);
const tone = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "text-good" : "text-bad");
const age = (at: string | null, now: number) => {
  if (!at) return "—";
  const m = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  return m < 120 ? `${m}m` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

function Cell({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase text-muted"><T s={label} /></dt>
      <dd className={`font-semibold tabular-nums ${className}`}>{value}</dd>
    </div>
  );
}

function PoolCard({ p, now, demo }: { p: Judged; now: number; demo: boolean }) {
  const m = p.momentum;
  const here = { chain: p.chain, address: p.token };
  const as = { as: "token" };
  return (
    <li className="card card-pad space-y-3">
      <div className="flex items-start gap-2">
        <TokenIcon url={p.logoUrl} text={p.symbol ?? "?"} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold"><a className="hover:text-accent hover:underline" href={exploreHref(here, [], as)}>{p.symbol ?? shortAddress(p.token, 4, 4)}</a> <span className="text-xs font-normal text-muted">{p.name}</span></p>
          <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted"><ChainTag chain={p.chain} /> <a className="font-mono text-accent hover:underline" href={exploreHref(here, [], as)}>{shortAddress(p.token, 4, 4)}</a> <CopyButton value={p.token} label="Copy token address" /></p>
        </div>
        <div className="w-24 shrink-0 text-right">
          <p className="text-lg font-semibold tabular-nums">{m.strength}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden><div className="h-full bg-accent" style={{ width: `${m.strength}%` }} /></div>
          <p className="text-[11px] text-muted"><T s={"activity strength"} /></p>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-4">
        <Cell label="Price" value={usd(p.priceUsd)} />
        <Cell label="5 min" value={pct(p.change.m5)} className={tone(p.change.m5)} />
        <Cell label="1 hour" value={pct(p.change.h1)} className={tone(p.change.h1)} />
        <Cell label="Volume speed" value={m.speed === null ? "—" : `${m.speed}×`} />
        <Cell label="5 min volume" value={usd(p.volume.m5)} />
        <Cell label="Buyers / sellers" value={`${p.flow.m5.buyers} / ${p.flow.m5.sellers}`} />
        <Cell label="Liquidity" value={usd(p.liquidityUsd)} />
        <Cell label="Pool age" value={age(p.createdAt, now)} />
      </dl>
      {m.warnings.length ? <p className="flex flex-wrap gap-1">{m.warnings.map((w) => <Badge key={w} tone="warn"><T s={MOMENTUM_WARNINGS[w]} /></Badge>)}</p> : null}
      <div className="flex flex-wrap gap-2">
        <a className="btn btn-primary" href={exploreHref(here, [], as)}><T s={"Analyze"} /></a>
        <a className="btn" href={exploreHref(here, [], { ...as, risk: "1" })}><T s={"Check risks"} /></a>
        {demo || !GECKO_NETWORK[p.chain] ? null : <a className="btn" href={`https://www.geckoterminal.com/${GECKO_NETWORK[p.chain]}/pools/${encodeURIComponent(p.pool)}`} target="_blank" rel="noopener noreferrer"><T s={"Chart"} /> ↗</a>}
      </div>
    </li>
  );
}

function Noticed({ chain, feed }: { chain: Chain; feed: Detection[] }) {
  const rows = feed.map((d) => ({ d, since: d.lastSeenAt > d.firstSeenAt ? priceChange(d.firstPriceUsd, d.lastPriceUsd) : null, peak: d.lastSeenAt > d.firstSeenAt ? priceChange(d.firstPriceUsd, d.peakPriceUsd) : null }));
  const known = rows.filter((r) => r.since !== null);
  return (
    <section className="card card-pad space-y-2" aria-labelledby="noticed-h">
      <h2 id="noticed-h" className="font-semibold"><T s={"Noticed earlier, and what happened after"} /> <span className="text-xs font-normal text-muted">({FEED_HOURS}h)</span></h2>
      {rows.length === 0 ? <p className="text-sm text-muted"><T s={"Nothing has been noticed yet."} /></p> : (
        <>
          {known.length ? <p className="text-sm tabular-nums"><T s={"Seen again"} />: {known.length} · <span className="text-good"><T s={"higher"} /> {known.filter((r) => r.since! > 0).length}</span> · <span className="text-bad"><T s={"lower"} /> {known.filter((r) => r.since! < 0).length}</span></p> : null}
          <ul className="max-h-96 divide-y divide-line overflow-auto text-sm">
            {rows.map(({ d, since, peak }) => (
              <li key={d.token} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <a className="font-semibold hover:text-accent hover:underline" href={exploreHref({ chain, address: d.token }, [], { as: "token" })}>{d.symbol ?? shortAddress(d.token, 4, 4)}</a>
                <span className="text-xs text-muted">{formatDateTime(d.firstSeenAt)}</span>
                <span className="tabular-nums">{usd(d.firstPriceUsd)}</span>
                <span className={`tabular-nums ${tone(since)}`}><T s={"since"} /> {pct(since)}</span>
                <span className="tabular-nums text-muted"><T s={"highest seen"} /> {pct(peak)}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted"><T s={"Prices are only from the checks that listed the token again, so tokens that dropped out of the lists keep their last seen price."} /></p>
        </>
      )}
    </section>
  );
}

const PROBLEMS = {
  off: "GeckoTerminal is switched off in Settings → Data providers.",
  unconfigured: "The app is not configured yet.",
  unanswered: "GeckoTerminal did not answer fully (its free limit is low). It is tried again at the next refresh.",
} as const;

export default async function TrendingPage({ searchParams }: { searchParams?: Promise<{ chain?: string }> }) {
  const sp = (await searchParams) ?? {};
  const chain: Chain = CHAINS.find((c) => c === sp.chain) ?? "solana";
  const t = await getT();
  const scan = await scanChain(chain);
  const now = Date.now();
  const stage = (s: Judged["momentum"]["stage"]) => scan.pools.filter((p) => p.momentum.stage === s);
  const starting = stage("starting");
  const grid = (list: Judged[]) => <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 [&>*]:min-w-0">{list.map((p) => <PoolCard key={p.token} p={p} now={now} demo={scan.demo} />)}</ul>;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader title={t("Trending")} subtitle={t("Tokens whose trading is speeding up right now. Observed activity, not a forecast.")} actions={<LiveRefresh seconds={60} />} />
      <nav aria-label="Chain" className="flex flex-wrap gap-2">
        {CHAINS.map((c) => <a key={c} className={`btn ${c === chain ? "btn-primary" : ""}`} aria-current={c === chain ? "page" : undefined} href={`/trending?chain=${c}`}><span className="inline-flex items-center gap-1"><ChainMark chain={c} />{CHAIN_NAMES[c]}</span></a>)}
      </nav>
      <TrendNotify items={starting.map((p) => ({ key: `${chain}:${p.token}`, title: `${p.symbol ?? shortAddress(p.token, 4, 4)} · ${CHAIN_NAMES[chain]}`, body: `5m ${pct(p.change.m5)} · ${p.flow.m5.buyers}/${p.flow.m5.sellers}` }))} />
      {scan.demo ? <Notice tone="bad" title={t("synthetic")}>{t("These are invented pools for trying the page.")}</Notice> : null}
      {scan.problem ? <Notice tone="warn" title={t("Not done")}>{t(PROBLEMS[scan.problem])}</Notice> : null}
      {scan.saved ? null : <Notice tone="warn" title={t("Not done")}>{t("The noticed list could not be stored. Check that migrations 0033 to 0036 are applied.")}</Notice>}
      <Notice tone="warn" title={t("Be careful with fast movers")}>{t("Many reverse within minutes, some cannot be sold, and trading can be staged to look busy. Check before acting.")}</Notice>

      <section className="space-y-2" aria-labelledby="start-h">
        <h2 id="start-h" className="text-base font-semibold"><T s={"Starting to move"} /> ({starting.length})</h2>
        {starting.length ? grid(starting) : <p className="text-sm text-muted"><T s={"Nothing in the lists is starting to move right now."} /></p>}
      </section>
      {([["running", "Already running"], ["fading", "Falling back"]] as const).map(([key, title]) => {
        const list = stage(key);
        return list.length ? (
          <details key={key}>
            <summary className="cursor-pointer font-semibold"><T s={title} /> ({list.length})</summary>
            <div className="mt-2">{grid(list)}</div>
          </details>
        ) : null;
      })}
      <Noticed chain={chain} feed={scan.feed} />
      <p className="text-xs text-muted">
        {scan.observedAt ? <><T s={"Read"} /> {formatDateTime(scan.observedAt)}. </> : null}
        <T s={"Source: GeckoTerminal trending and new pool lists, which hold only a few dozen pools; data can be about a minute old."} />
      </p>
    </div>
  );
}
