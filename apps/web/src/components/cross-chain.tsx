import { CHAIN_NAMES, exploreHref, shortAddress, type Chain, type CrossChainData, type ExploreRef, type LiquidityLevel, type MatchBasis } from "@smia/shared";
import type { Stored } from "@/lib/evm-snapshot";
import { formatDateTime } from "@/lib/format";
import { ChainIcon } from "./chain-icon";
import { CopyButton } from "./copy-button";
import { Badge } from "./ui";
import { T } from "./t";

const price = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4, maximumFractionDigits: 12 }).format(n)}`);
const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(n)}`);

const BASIS: Record<MatchBasis | "this", { text: string; hint: string; tone: "accent" | "good" | "info" | "neutral" | "bad" }> = {
  this: { text: "this token", hint: "The token you are looking at", tone: "accent" },
  verified: { text: "verified list", hint: "Both contracts are in the app’s verified list as the same coin", tone: "good" },
  "same-address": { text: "same address", hint: "The same address on another chain: often the same deployment, but not proven", tone: "info" },
  "name-symbol": { text: "same name and symbol", hint: "Anyone can copy a name and symbol: not proof of the same coin", tone: "neutral" },
  "symbol-only": { text: "same symbol only", hint: "Many unrelated tokens share a symbol", tone: "neutral" },
  lookalike: { text: "not on the verified list", hint: "Same symbol as a verified coin, but this contract is not the verified one: probably an imitation", tone: "bad" },
};
const LEVEL: Record<LiquidityLevel, { text: string; tone: "good" | "info" | "warn" | "bad" | "neutral" }> = {
  deep: { text: "deep", tone: "good" },
  moderate: { text: "moderate", tone: "info" },
  thin: { text: "thin", tone: "warn" },
  "very-thin": { text: "very thin", tone: "bad" },
  none: { text: "no liquidity", tone: "bad" },
  unknown: { text: "unknown", tone: "neutral" },
};

/**
 * Where else this coin trades: each network with its price, pool depth and how it was matched, the price gap between
 * networks, and whether liquidity is there. Nothing is read until `readHref` is followed.
 */
export function CrossChain({ chain: _chain, stored, asked, readHref, againHref, trail = [] }: {
  chain: Chain; stored: Stored<CrossChainData> | null; asked: boolean; readHref: string; againHref: string; trail?: ExploreRef[];
}) {
  const data = stored?.data;
  const compared = data?.rows.filter((r) => r.compared) ?? [];
  const reference = data?.spread?.referenceChain;
  return (
    <section className="card card-pad space-y-2" aria-labelledby="cc-h">
      <h2 id="cc-h" className="text-sm font-semibold"><T s={"Other networks"} />{data ? ` (${data.rows.filter((r) => r.basis !== "this").length})` : ""}</h2>
      {!data ? (
        <>
          {asked ? <p className="text-sm text-warn"><T s={"Not available: it needs live mode, the chain’s data key and remaining daily budget."} /></p> : null}
          <a className="btn" data-live href={readHref}><T s={"Find on other networks"} /></a>
          <p className="text-xs text-muted"><T s={"Looks for the same coin on the other networks and reads price and liquidity there: 2 to 4 free DexScreener calls, no key budget used."} /></p>
        </>
      ) : (
        <>
          {data.verified ? <p className="text-xs text-good"><T s={"This is a verified coin: its other networks come from the app’s verified list."} /></p> : null}
          {data.spread ? (
            <p className={`rounded-lg border p-2 text-sm ${data.spread.suspicious ? "border-warn/60" : "border-line"}`}>
              <T s={"Price gap between networks"} />: <b className="tabular-nums">{data.spread.pct}%</b>{" "}
              (<T s={"lowest"} /> {CHAIN_NAMES[data.spread.lowChain]}, <T s={"highest"} /> {CHAIN_NAMES[data.spread.highChain]})
              {data.spread.suspicious ? <span className="block text-xs text-warn"><T s={"A gap this large usually means a different token or a stale pool, not a real price difference."} /></span> : null}
            </p>
          ) : (
            <p className="text-sm text-muted"><T s={"No price gap can be shown: fewer than two networks have a matched pool deep enough to compare."} /></p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line">
                <th className="th"><T s={"Network"} /></th><th className="th"><T s={"Matched by"} /></th><th className="th text-right"><T s={"Price"} /></th>
                <th className="th text-right"><T s={"vs reference"} /></th><th className="th text-right"><T s={"Liquidity"} /></th><th className="th text-right"><T s={"24h volume"} /></th><th className="th text-right"><T s={"$1,000 swap moves price"} /></th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.rows.map((r) => {
                  const b = BASIS[r.basis];
                  const lv = LEVEL[r.level];
                  return (
                    <tr key={`${r.chain}|${r.address}`} className={r.basis === "this" ? "bg-accent/10" : r.basis === "lookalike" ? "opacity-70" : ""}>
                      <td className="td">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <ChainIcon chain={r.chain} size={16} /><b>{CHAIN_NAMES[r.chain]}</b>
                          {r.basis === "this" ? <span className="font-mono text-xs">{shortAddress(r.address, 6, 6)}</span> : <a className="font-mono text-xs hover:text-accent hover:underline" href={exploreHref({ chain: r.chain, address: r.address }, trail, { as: "token" })}>{shortAddress(r.address, 6, 6)}</a>}
                          <CopyButton value={r.address} label="Copy address" />
                          {r.symbol ? <span className="text-xs text-muted">{r.symbol}</span> : null}
                        </span>
                      </td>
                      <td className="td"><Badge tone={b.tone} title={b.hint}><T s={b.text} /></Badge></td>
                      <td className="td text-right tabular-nums">{price(r.priceUsd)}</td>
                      <td className="td text-right tabular-nums">
                        {r.compared ? (r.diffPct === null ? <span className="text-muted">{r.chain === reference ? <T s={"reference"} /> : "—"}</span> : `${r.diffPct > 0 ? "+" : ""}${r.diffPct}%`) : <span className="text-muted" title="Not compared: weaker match or pool too thin"><T s={"not compared"} /></span>}
                      </td>
                      <td className="td text-right tabular-nums"><span className="mr-1">{usd(r.liquidityUsd)}</span><Badge tone={lv.tone}><T s={lv.text} /></Badge></td>
                      <td className="td text-right tabular-nums">{usd(r.volume24hUsd)}</td>
                      <td className="td text-right tabular-nums">{r.impact1kPct === null ? "—" : `${r.impact1kPct}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.missing.length ? <p className="text-xs text-muted"><T s={"No matching market found on"} />: {data.missing.map((c) => CHAIN_NAMES[c]).join(", ")}.</p> : null}
          {data.history.length > 1 ? (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer"><T s={"Earlier readings"} /> ({data.history.length - 1})</summary>
              <ul className="mt-1 space-y-0.5 tabular-nums">
                {[...data.history].reverse().slice(1, 11).map((p) => (
                  <li key={p.at}>{formatDateTime(p.at)} · <T s={"price gap"} />: {p.spreadPct === null ? "—" : `${p.spreadPct}%`} · {p.rows.map((x) => `${CHAIN_NAMES[x.chain]} ${price(x.priceUsd)}`).join(" · ")}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className="text-xs text-muted">
            <T s={"Pool prices at the time of reading, matched by address, name and symbol: a match is not proof of the same coin. A price gap is not a trading opportunity: bridge cost, fees, pool depth and delay are not counted. The swap figure assumes a simple constant-product pool and is only a rough guide."} />{" "}
            {compared.length < 2 ? null : <T s={"Only matched pools with at least $5,000 liquidity are compared."} />}
          </p>
          {data.source === "demo" ? <p className="text-xs text-warn"><T s={"Synthetic demo data."} /></p> : null}
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span><T s={stored!.saved ? "Saved result, read" : "Read"} /> {formatDateTime(stored!.observedAt)}</span>
            <a className="underline" data-live href={againHref}><T s={"Search again"} /></a>
            {stored!.saved ? null : <span className="text-warn"><T s={"Not saved: apply database migration 0038."} /></span>}
          </p>
        </>
      )}
    </section>
  );
}
