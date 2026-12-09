import { CHAIN_NAMES, exploreHref, isEvmChain, liquidityChange, poolHealth, shortAddress, type Chain, type HealthFlag, type LiquidityFlag, type LpVerdict } from "@smia/shared";
import { getPoolAnalysis, type PoolAnalysisData, type PoolRead } from "@/lib/pool-chain";
import { formatDateTime } from "@/lib/format";
import { Badge } from "./ui";
import { T } from "./t";

export interface PoolHistoryPoint { fetchedAt: string; liquidityUsd: number | null; volume24hUsd: number | null; metadata?: unknown }

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(n)}`);
const price = (n: number | null) => (n === null ? "—" : new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 }).format(n));
const signed = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`);

const CHANGE: Record<LiquidityFlag, { text: string; tone: "bad" | "warn" | "good" | "neutral" }> = {
  pull: { text: "Liquidity fell sharply", tone: "bad" },
  drop: { text: "Liquidity fell", tone: "warn" },
  surge: { text: "Liquidity grew sharply", tone: "warn" },
  stable: { text: "No large change", tone: "good" },
  unknown: { text: "Not enough readings", tone: "neutral" },
};

const HEALTH: Record<HealthFlag, string> = {
  no_sells: "Buys only, no sells seen",
  heavy_selling: "Mostly sells",
  heavy_buying: "Mostly buys",
  very_high_turnover: "Volume far above liquidity",
  almost_no_trading: "Almost no trading",
  thin_pool: "Thin pool",
};

const LP: Record<LpVerdict, { text: string; tone: "bad" | "warn" | "good" | "neutral" }> = {
  burned: { text: "Burned", tone: "good" },
  locked: { text: "Locked", tone: "good" },
  burned_or_locked: { text: "Burned or locked", tone: "good" },
  one_holder: { text: "Held by one address", tone: "warn" },
  spread: { text: "Spread over several holders", tone: "neutral" },
  not_assessable: { text: "Not enough read", tone: "neutral" },
};

function counts(m: unknown): { buys: number | null; sells: number | null } {
  const o = (m ?? {}) as { buys24h?: unknown; sells24h?: unknown };
  return { buys: typeof o.buys24h === "number" ? o.buys24h : null, sells: typeof o.sells24h === "number" ? o.sells24h : null };
}

/** The part that needs no chain read: it comes from the stored market readings. */
function FromReadings({ history }: { history: PoolHistoryPoint[] }) {
  const sorted = [...history].sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt));
  const latest = sorted[0];
  if (!latest) return null;
  const change = liquidityChange(sorted.map((h) => ({ at: h.fetchedAt, liquidityUsd: h.liquidityUsd })));
  const c = counts(latest.metadata);
  const health = poolHealth({ buys24h: c.buys, sells24h: c.sells, volume24hUsd: latest.volume24hUsd, liquidityUsd: latest.liquidityUsd });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1 rounded-lg border border-line p-3 text-sm">
        <div className="text-[11px] font-semibold uppercase text-muted"><T s={"Liquidity change"} /></div>
        <Badge tone={CHANGE[change.flag].tone}><T s={CHANGE[change.flag].text} /></Badge>
        {change.fromUsd !== null && change.toUsd !== null ? (
          <p className="text-xs text-muted">{money(change.fromUsd)} → {money(change.toUsd)} ({signed(change.changePct)}), {(change.hours ?? 0) < 1 ? <>{Math.max(1, Math.round((change.hours ?? 0) * 60))} <T s={"minutes"} /></> : <>{Math.round(change.hours ?? 0)} <T s={"hours"} /></>}</p>
        ) : <p className="text-xs text-muted"><T s={"Needs at least two readings within a day."} /></p>}
      </div>
      <div className="space-y-1 rounded-lg border border-line p-3 text-sm">
        <div className="text-[11px] font-semibold uppercase text-muted"><T s={"Trading health"} /></div>
        <div className="flex flex-wrap gap-1">
          {health.flags.length ? health.flags.map((f) => <Badge key={f} tone={f === "heavy_buying" ? "neutral" : "warn"}><T s={HEALTH[f]} /></Badge>) : <Badge tone="good"><T s={"No flags"} /></Badge>}
        </div>
        <p className="text-xs text-muted">
          {health.buys !== null && health.sells !== null ? <>{health.buys} <T s={"buys"} /> / {health.sells} <T s={"sells"} /> · </> : null}
          {health.turnover !== null ? <>{health.turnover.toFixed(2)}× <T s={"volume to liquidity"} /></> : null}
        </p>
      </div>
    </div>
  );
}

function PoolRow({ p, chain }: { p: PoolRead; chain: Chain }) {
  return (
    <tr className="border-t border-line align-top">
      <td className="py-1.5 pr-3">
        <a className="font-mono text-xs hover:text-accent hover:underline" title={p.pool} href={exploreHref({ chain, address: p.pool })}>{shortAddress(p.pool, 6, 4)}</a>
        <div className="text-[11px] text-muted">{p.dex}{p.fee !== null ? ` · ${p.fee / 10000}%` : ""}</div>
        {p.factory ? <div className="text-[11px] text-muted"><T s={"factory"} /> <span className="font-mono" title={p.factory}>{shortAddress(p.factory, 6, 4)}</span></div> : null}
        {p.isMain ? <Badge tone="accent"><T s={"market source's pool"} /></Badge> : null}
      </td>
      <td className="py-1.5 pr-3 text-xs">{p.kind}</td>
      <td className="py-1.5 pr-3 text-right tabular-nums">{price(p.priceInQuote)}</td>
      <td className="py-1.5 pr-3 text-right tabular-nums">
        {money(p.tvlUsd ?? p.sourceLiquidityUsd)}
        {p.tvlUsd === null && p.sourceLiquidityUsd !== null ? <div className="text-[11px] text-muted"><T s={"market source"} /></div> : null}
      </td>
      <td className="py-1.5 pr-3 text-right tabular-nums">{signed(p.gapVsMainPct)}</td>
      <td className="py-1.5 text-xs">
        {p.kind === "v3" ? <span className="text-muted"><T s={"Position NFTs (no liquidity tokens)"} /></span> : p.lp ? (
          <div className="space-y-0.5">
            <Badge tone={LP[p.lp.verdict].tone}><T s={LP[p.lp.verdict].text} /></Badge>
            <div className="text-muted tabular-nums">{p.lp.burnedPct}% <T s={"burned"} />{p.lp.lockedPct ? <> · {p.lp.lockedPct}% <T s={"locked"} /></> : null}</div>
            {p.lp.topHolder ? (
              <div className="text-muted">
                <T s={"largest holder"} />{" "}
                <a className="font-mono hover:underline" href={exploreHref({ chain, address: p.lp.topHolder.address })}>{shortAddress(p.lp.topHolder.address, 4, 4)}</a> {p.lp.topHolder.pct}%
                {p.topHolderIsContract ? <> · <T s={"a contract (may be a lock: check it)"} /></> : null}
              </div>
            ) : null}
            <div className="text-muted"><T s={"read"} /> {p.lp.coveredPct}% <T s={"of the supply"} /></div>
          </div>
        ) : <span className="text-muted">—</span>}
      </td>
    </tr>
  );
}

function ChainPart({ data, chain }: { data: PoolAnalysisData | null; chain: Chain }) {
  if (!data) return <p className="text-sm text-muted"><T s={"Not available: it needs live mode, the chain's Alchemy key and remaining daily budget."} /></p>;
  const v = data.verify;
  return (
    <div className="space-y-3">
      {v ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={v.status === "match" ? "good" : v.status === "differs" ? "bad" : "neutral"}>
            <T s={v.status === "match" ? "Price read from the pool matches the market source" : v.status === "differs" ? "Price read from the pool differs from the market source" : "Could not compare prices"} />
          </Badge>
          {v.gapPct !== null ? <span className="text-xs text-muted tabular-nums">{signed(v.gapPct)}</span> : null}
        </div>
      ) : null}
      {data.mainOutsideScan ? <p className="text-xs text-warn"><T s={"The market source's pool is not from a scanned factory, so it was read directly."} /></p> : null}
      {data.pools.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase text-muted">
                <th className="pb-1 pr-3"><T s={"Pool"} /></th><th className="pb-1 pr-3"><T s={"Type"} /></th>
                <th className="pb-1 pr-3 text-right"><T s={"Price in pair token"} /></th><th className="pb-1 pr-3 text-right"><T s={"Value"} /></th>
                <th className="pb-1 pr-3 text-right"><T s={"Gap to main pool"} /></th><th className="pb-1"><T s={"Liquidity tokens"} /></th>
              </tr>
            </thead>
            <tbody>{data.pools.map((p) => <PoolRow key={p.pool} p={p} chain={chain} />)}</tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted"><T s={"No pool found for this token."} /></p>}
      {data.search.queries === 0 ? <p className="text-xs text-muted"><T s={"No factory is scanned for this network, so only the market source's pool was read."} /></p>
        : data.search.failed > 0 ? <p className="text-xs text-warn">{data.search.failed}/{data.search.queries} <T s={"factory searches were refused by the provider (a block-range or result limit), so pools may be missing."} /></p>
        : <p className="text-xs text-muted">{data.found} <T s={"pools found from factory creation events; the first 8 are read."} /></p>}
    </div>
  );
}

/**
 * Pool analysis for a token. The first row comes from stored market readings and needs no provider call; the table is read
 * from the chain (Uniswap v2/v3 style pools of the known factories, plus the market source's own pool).
 */
export async function PoolAnalysis({ chain, address, history = [], asOf }: { chain: Chain; address: string; history?: PoolHistoryPoint[]; asOf?: string }) {
  const data = isEvmChain(chain) ? await getPoolAnalysis(chain, address) : null;
  return (
    <section className="card card-pad space-y-3" aria-labelledby="pa-h">
      <h2 id="pa-h" className="text-sm font-semibold"><T s={"Pool analysis"} /></h2>
      <FromReadings history={history} />
      {isEvmChain(chain) ? <ChainPart data={data} chain={chain} /> : <p className="text-xs text-muted"><T s={"Direct pool reads cover EVM networks only."} /></p>}
      <p className="text-xs text-muted"><T s={"Observed figures from the pool contracts and market readings. This is not a safety verdict: a locked pool can still be risky and an unlocked one can be fine."} />{asOf ? ` ${formatDateTime(asOf)}` : ""}</p>
    </section>
  );
}

interface GroupMember { tokenId: string; chain: Chain; address: string }

const BEST_LP: LpVerdict[] = ["burned", "locked", "burned_or_locked", "spread", "one_holder", "not_assessable"];

function lpOf(pools: PoolRead[]): LpVerdict | null {
  const found = pools.flatMap((p) => (p.lp ? [p.lp.verdict] : []));
  return BEST_LP.find((v) => found.includes(v)) ?? null;
}

/**
 * The same coin on several networks (a group the user linked). Every network's pools are read on their own and shown side by
 * side; prices stay in each network's own pair token and nothing is added up across networks except the value column.
 */
export async function PoolGroupAnalysis({ members, currentTokenId, history }: { members: GroupMember[]; currentTokenId: string; history: PoolHistoryPoint[] }) {
  const reads = await Promise.all(members.map(async (m) => ({ m, data: isEvmChain(m.chain) ? await getPoolAnalysis(m.chain, m.address) : null })));
  const total = reads.reduce((s, r) => s + (r.data?.pools.reduce((a, p) => a + (p.tvlUsd ?? 0), 0) ?? 0), 0);
  const current = members.find((m) => m.tokenId === currentTokenId) ?? members[0]!;
  return (
    <div className="space-y-4">
      <section className="card card-pad space-y-3" aria-labelledby="pg-h">
        <h2 id="pg-h" className="text-sm font-semibold"><T s={"Pools on all linked networks"} /></h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase text-muted">
                <th className="pb-1 pr-3"><T s={"Chain"} /></th><th className="pb-1 pr-3 text-right"><T s={"Pools"} /></th>
                <th className="pb-1 pr-3 text-right"><T s={"Value"} /></th><th className="pb-1 pr-3"><T s={"Price check"} /></th><th className="pb-1"><T s={"Liquidity tokens"} /></th>
              </tr>
            </thead>
            <tbody>
              {reads.map(({ m, data }) => {
                const lp = data ? lpOf(data.pools) : null;
                const value = data ? data.pools.reduce((a, p) => a + (p.tvlUsd ?? 0), 0) : 0;
                return (
                  <tr key={m.tokenId} className="border-t border-line">
                    <td className="py-1.5 pr-3 font-medium">{CHAIN_NAMES[m.chain]}{m.tokenId === currentTokenId ? <> <Badge tone="info"><T s={"current"} /></Badge></> : null}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{data ? data.pools.length : "—"}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{data && value > 0 ? money(value) : "—"}</td>
                    <td className="py-1.5 pr-3">{data?.verify ? <Badge tone={data.verify.status === "match" ? "good" : data.verify.status === "differs" ? "bad" : "neutral"}><T s={data.verify.status === "match" ? "matches" : data.verify.status === "differs" ? "differs" : "unknown"} /></Badge> : "—"}</td>
                    <td className="py-1.5">{lp ? <Badge tone={LP[lp].tone}><T s={LP[lp].text} /></Badge> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">
          {total > 0 ? <><T s={"Total value of the pools that could be valued"} />: {money(total)}. </> : null}
          <T s={"Networks are read separately. Prices are not compared across networks because each network's pair token differs."} />
        </p>
      </section>
      <PoolAnalysis chain={current.chain} address={current.address} history={history} />
      {members.filter((m) => m.tokenId !== currentTokenId).map((m) => (
        <details key={m.tokenId} className="card card-pad">
          <summary className="cursor-pointer text-sm font-semibold">{CHAIN_NAMES[m.chain]} · <T s={"Pool analysis"} /></summary>
          <div className="mt-3"><PoolAnalysis chain={m.chain} address={m.address} /></div>
        </details>
      ))}
    </div>
  );
}
