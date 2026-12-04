import { AUTO_LABEL_SOURCE, HOLDER_CATEGORIES, MANUAL_LABEL_SOURCE, exploreHref, limitHolders, matchEarlyBuyers, shortAddress, type BuyerRef, type Chain, type ExploreRef, type NamedHolder } from "@smia/shared";
import { removeHolderLabelAction, renameHolderAction } from "@/app/relationships/labels/holder-actions";
import { getListLimits, nameHolders } from "@/lib/holder-names";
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

const FROM = (n: NamedHolder) => {
  if (n.basis === "pool-address") return "pool address (DexScreener)";
  if (n.basis === "source-tag") return "source tag (GoPlus)";
  if (n.from?.source === AUTO_LABEL_SOURCE) return "named automatically";
  if (n.from?.source === MANUAL_LABEL_SOURCE) return "named by you";
  if (n.from?.source === "builtin") return "built-in";
  return n.from?.source ?? "";
};

/** Rename / remove the name the app holds for an address. Plain forms: they keep working in a part of the page swapped in without scripts. */
function EditName({ n, chain, back }: { n: NamedHolder; chain: Chain; back: string }) {
  const id = `eh-${n.holder.address.slice(0, 10)}`;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted hover:underline"><T s={"edit name"} /></summary>
      <form action={renameHolderAction} className="mt-1 flex flex-wrap items-center gap-2">
        <input type="hidden" name="chain" value={chain} />
        <input type="hidden" name="address" value={n.holder.address} />
        <input type="hidden" name="back" value={back} />
        <label className="sr-only" htmlFor={`${id}-n`}><T s={"Name"} /></label>
        <input id={`${id}-n`} name="name" required maxLength={80} defaultValue={n.name ?? ""} placeholder="Name" className="input !w-48" />
        <label className="sr-only" htmlFor={`${id}-c`}><T s={"Kind"} /></label>
        <select id={`${id}-c`} name="category" defaultValue={HOLDER_CATEGORIES.includes(n.category as never) ? String(n.category) : "other"} className="input !w-32">
          {HOLDER_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button type="submit" className="btn"><T s={"Save name"} /></button>
        {n.name ? <button type="submit" formAction={removeHolderLabelAction} formNoValidate className="btn"><T s={"Remove name"} /></button> : null}
      </form>
    </details>
  );
}

function Row({ n, i, chain, trail, info, rank, back }: { n: NamedHolder; i: number; chain: Chain; trail: ExploreRef[]; info: Awaited<ReturnType<typeof describeAddresses>>; rank: Map<string, number | null>; back: string }) {
  const h = n.holder;
  const known = info.get(h.address);
  const name = n.name ?? known?.saved?.displayLabel ?? null;
  return (
    <tr className={rank.has(h.address) ? "bg-accent/10" : ""}>
      <td className="td tabular-nums">{i + 1}</td>
      <td className="td">
        <span className="flex flex-wrap items-center gap-1.5">
          <Identicon value={h.address} size={20} />
          <a className="font-semibold hover:text-accent hover:underline" href={exploreHref({ chain, address: h.address }, trail)} title="Open the profile of this address">{name ?? <span className="font-mono">{shortAddress(h.address, 6, 6)}</span>}</a>
          <CopyButton value={h.address} label="Copy address" />
          {rank.has(h.address) ? <Badge tone="accent"><T s={"early buyer"} />{rank.get(h.address) ? ` #${rank.get(h.address)}` : ""}</Badge> : null}
          {n.group === "infra" && !n.name ? <Badge tone="warn" title="A contract with no name: pools, vaults and exchanges often hold a lot without being a trader"><T s={"unnamed contract"} /></Badge> : null}
          {n.basis ? <Badge tone={n.basis === "saved" ? "info" : "neutral"} title={n.from ? `${n.from.source}${n.from.sourceId ? ` · ${n.from.sourceId}` : ""}` : undefined}>{FROM(n)}</Badge> : null}
          {h.locked ? <Badge><T s={"locked"} /></Badge> : null}
          {known?.saved ? <Badge tone="accent"><T s={"saved"} /></Badge> : null}
        </span>
        {name ? <span className="block font-mono text-[11px] text-muted" title={h.address}>{shortAddress(h.address, 8, 8)}</span> : null}
        <EditName n={n} chain={chain} back={back} />
      </td>
      <td className="td text-right tabular-nums">{h.pct === null ? "—" : `${h.pct}%`}</td>
      <td className="td text-right tabular-nums">{h.amount === null ? "—" : formatAmount(h.amount, 2)}</td>
    </tr>
  );
}

function Table({ rows, start, chain, trail, info, rank, back, title }: { rows: NamedHolder[]; start: number; chain: Chain; trail: ExploreRef[]; info: Awaited<ReturnType<typeof describeAddresses>>; rank: Map<string, number | null>; back: string; title: string }) {
  if (!rows.length) return null;
  return (
    <div className="space-y-1">
      <h3 className="text-xs font-semibold uppercase text-muted"><T s={title} /> ({rows.length})</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead><tr className="border-b border-line"><th className="th">#</th><th className="th"><T s={"Holder"} /></th><th className="th text-right">%</th><th className="th text-right"><T s={"Amount"} /></th></tr></thead>
          <tbody className="divide-y divide-line">{rows.map((n, i) => <Row key={n.holder.address} n={n} i={start + i} chain={chain} trail={trail} info={info} rank={rank} back={back} />)}</tbody>
        </table>
      </div>
    </div>
  );
}

async function BigHoldersView({ chain, stored, asked, buyers, readHref, againHref, trail }: {
  chain: Chain; stored: Stored<HoldersData> | null; asked: boolean; buyers: readonly BuyerRef[]; readHref: string; againHref: string; trail: ExploreRef[];
}) {
  const data = stored?.data;
  const info = await describeAddresses(chain, data?.holders.map((h) => h.address) ?? []);
  const named = data ? await nameHolders(chain, data) : [];
  const shown = (await getListLimits()).holders;
  const { infra, holders, hidden } = limitHolders(named, shown);
  const match = data ? matchEarlyBuyers(data.holders, buyers) : null;
  const rank = new Map(match?.matches.map((m) => [m.address, m.rank]) ?? []);
  return (
    <section className="card card-pad space-y-3" aria-labelledby="bh-h">
      <h2 id="bh-h" className="text-sm font-semibold"><T s={"Big holders"} />{data ? ` (${data.holders.length})` : ""}</h2>
      {!data ? (
        <>
          {asked ? <p className="text-sm text-warn"><T s={"Not available: it needs live mode, the chain’s data key and remaining daily budget."} /></p> : null}
          <a className="btn" data-live href={readHref}><T s={"Find big holders"} /></a>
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
          <Table rows={infra} start={0} chain={chain} trail={trail} info={info} rank={rank} back={readHref} title="Exchanges and pools" />
          <Table rows={holders} start={0} chain={chain} trail={trail} info={info} rank={rank} back={readHref} title="Other holders" />
          {hidden || data.leftOut ? <p className="text-xs text-muted"><T s={"Other holders left out because of the limit in Settings"} />: {hidden + (data.leftOut ?? 0)}</p> : null}
          <p className="text-xs text-muted">
            <T s={"Balances at the time of reading. Names come from a source (a DEX listing of the pool address, the holder list’s own tag, built-in or imported labels) and are claims, not proof: rename or remove one with “edit name”. Exchanges and pools are not smart wallets."} />{" "}
            {data.source === "goplus" ? <T s={"Source: GoPlus, ten largest only."} /> : <T s={"Source: the 20 largest token accounts, grouped by owner."} />}
          </p>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span><T s={stored!.saved ? "Saved result, read" : "Read"} /> {formatDateTime(stored!.observedAt)}</span>
            <a className="underline" data-live href={againHref}><T s={"Search again"} /></a>
            {stored!.saved ? null : <span className="text-warn"><T s={"Not saved: apply database migration 0037."} /></span>}
          </p>
        </>
      )}
    </section>
  );
}
