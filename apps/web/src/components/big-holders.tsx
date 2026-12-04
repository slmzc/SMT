import { exploreHref, matchEarlyBuyers, shortAddress, type BuyerRef, type Chain, type ExploreRef } from "@smia/shared";
import type { Stored } from "@/lib/evm-snapshot";
import { describeAddresses } from "@/lib/explore";
import { formatAmount, formatDateTime } from "@/lib/format";
import type { HoldersData } from "@smia/shared";
import { CopyButton } from "./copy-button";
import { Identicon } from "./identicon";
import { Badge } from "./ui";
import { T } from "./t";

const KIND = { wallet: "wallet", contract: "contract or pool", unknown: "unknown" } as const;

/**
 * The biggest holders of a token, with the early buyers among them marked. `readHref` / `againHref` are the links that
 * read (or re-read) the list; nothing is read until one is followed.
 */
export function BigHolders({ chain, stored, asked, buyers, readHref, againHref, trail = [] }: {
  chain: Chain; stored: Stored<HoldersData> | null; asked: boolean; buyers: readonly BuyerRef[]; readHref: string; againHref: string; trail?: ExploreRef[];
}) {
  return <BigHoldersView chain={chain} stored={stored} asked={asked} buyers={buyers} readHref={readHref} againHref={againHref} trail={trail} />;
}

async function BigHoldersView({ chain, stored, asked, buyers, readHref, againHref, trail }: {
  chain: Chain; stored: Stored<HoldersData> | null; asked: boolean; buyers: readonly BuyerRef[]; readHref: string; againHref: string; trail: ExploreRef[];
}) {
  const data = stored?.data;
  const info = await describeAddresses(chain, data?.holders.map((h) => h.address) ?? []);
  const match = data ? matchEarlyBuyers(data.holders, buyers) : null;
  const rank = new Map(match?.matches.map((m) => [m.address, m.rank]) ?? []);
  return (
    <section className="card card-pad space-y-2" aria-labelledby="bh-h">
      <h2 id="bh-h" className="text-sm font-semibold"><T s={"Big holders"} />{data ? ` (${data.holders.length})` : ""}</h2>
      {!data ? (
        <>
          {asked ? <p className="text-sm text-warn"><T s={"Not available: it needs live mode, the chain’s data key and remaining daily budget."} /></p> : null}
          <a className="btn" href={readHref}><T s={"Find big holders"} /></a>
          <p className="text-xs text-muted">{chain === "solana" ? <T s={"Reads the 20 largest token accounts: 4 provider calls."} /> : <T s={"Reads GoPlus’s list of the 10 largest holders: no provider calls."} />}</p>
        </>
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums">
            {data.listedPct !== null ? <span><T s={"Listed holders together"} />: <b>{data.listedPct}%</b></span> : null}
            {data.totalHolders ? <span><T s={"All holders"} />: {formatAmount(data.totalHolders, 0)}</span> : null}
          </p>
          {buyers.length ? (
            <p className={`rounded-lg border p-2 text-sm ${match!.matches.length ? "border-accent/50" : "border-line"}`}>
              {match!.matches.length
                ? <><b>{match!.matches.length}</b> <T s={"of the early buyers are still among the big holders"} />{match!.heldPct !== null ? <> · {match!.heldPct}% <T s={"of the supply together"} /></> : null}</>
                : <T s={"None of the listed early buyers is among these big holders."} />}
            </p>
          ) : <p className="text-xs text-muted"><T s={"Early buyers have not been read for this token, so no match can be shown."} /></p>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead><tr className="border-b border-line"><th className="th">#</th><th className="th"><T s={"Holder"} /></th><th className="th text-right">%</th><th className="th text-right"><T s={"Amount"} /></th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.holders.map((h, i) => {
                  const known = info.get(h.address);
                  const label = known?.saved?.displayLabel ?? known?.entity?.label ?? h.tag;
                  return (
                    <tr key={h.address} className={rank.has(h.address) ? "bg-accent/10" : ""}>
                      <td className="td tabular-nums">{i + 1}</td>
                      <td className="td">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Identicon value={h.address} size={20} />
                          <a className="font-mono font-semibold hover:text-accent hover:underline" href={exploreHref({ chain, address: h.address }, trail)}>{label ?? shortAddress(h.address, 6, 6)}</a>
                          <CopyButton value={h.address} label="Copy address" />
                          {rank.has(h.address) ? <Badge tone="accent"><T s={"early buyer"} />{rank.get(h.address) ? ` #${rank.get(h.address)}` : ""}</Badge> : null}
                          {h.kind !== "wallet" ? <Badge tone="warn" title="Pools, vaults and exchanges often hold a lot without being a trader"><T s={KIND[h.kind]} /></Badge> : null}
                          {h.locked ? <Badge><T s={"locked"} /></Badge> : null}
                          {known?.saved ? <Badge tone="accent"><T s={"saved"} /></Badge> : null}
                          {known?.entity ? <Badge tone="warn">{known.entity.kind}</Badge> : null}
                        </span>
                      </td>
                      <td className="td text-right tabular-nums">{h.pct === null ? "—" : `${h.pct}%`}</td>
                      <td className="td text-right tabular-nums">{h.amount === null ? "—" : formatAmount(h.amount, 2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            <T s={"Balances at the time of reading. Big holders are often pools, exchanges or the team: this is not a list of smart wallets."} />{" "}
            {data.source === "goplus" ? <T s={"Source: GoPlus, ten largest only."} /> : <T s={"Source: the 20 largest token accounts, grouped by owner."} />}
          </p>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span><T s={stored!.saved ? "Saved result, read" : "Read"} /> {formatDateTime(stored!.observedAt)}</span>
            <a className="underline" href={againHref}><T s={"Search again"} /></a>
            {stored!.saved ? null : <span className="text-warn"><T s={"Not saved: apply database migration 0037."} /></span>}
          </p>
        </>
      )}
    </section>
  );
}
