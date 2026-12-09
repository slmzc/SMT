import { isEvmChain, type BuyerRef, type Chain } from "@smia/shared";
import { isLive, readAsk } from "@/lib/auto-read";
import { launchOf } from "@/lib/cached-reads";
import { loadHolders } from "@/lib/holders";
import { BigHolders } from "./big-holders";
import { EvmLaunchPanel, EvmRiskCard } from "./evm-intel";
import { GoPlusCard } from "./goplus-card";
import { LiveLinks } from "./live-links";
import { PoolAnalysis, PoolGroupAnalysis, type PoolHistoryPoint } from "./pool-analysis";
import { Defer, LiveRegion } from "./live-region";

type Flags = Record<string, string | undefined>;
interface Props { tokenId: string; chain: Chain; address: string; flags: Flags; /** Early buyers already known from the saved analysis (Solana). */ savedBuyers: BuyerRef[]; /** Stored market readings, newest first. */ history?: PoolHistoryPoint[]; /** Networks the user linked as the same coin (with this token). */ group?: { tokenId: string; chain: Chain; address: string }[] }

async function Holders({ tokenId, chain, address, flags, savedBuyers }: Props) {
  const b = isEvmChain(chain) ? await readAsk(flags, "buyers", `${chain}|${address}`) : null;
  const refs: BuyerRef[] = isEvmChain(chain)
    ? ((await launchOf(chain, address, Boolean(b?.read), Boolean(b?.again)))?.data.buyers ?? []).map((x) => ({ address: x.address, rank: x.rank }))
    : savedBuyers;
  const h = await readAsk(flags, "holders", `${chain}|${address}`);
  const stored = await loadHolders(chain, address, { read: h.read, again: h.again, seed: refs.map((r) => r.address) });
  return <BigHolders chain={chain} stored={stored} asked={h.read} buyers={refs} readHref={`/tokens/${tokenId}?holders=1`} againHref={`/tokens/${tokenId}?holders=again`} />;
}

async function Launch({ tokenId, chain, address, flags }: Props) {
  if (!isEvmChain(chain)) return null;
  const b = await readAsk(flags, "buyers", `${chain}|${address}`);
  return <EvmLaunchPanel chain={chain} tokenId={tokenId} token={address} show={b.read && !b.again} again={b.again} />;
}

/**
 * The parts of a saved token page that read from the chain. Each fills in by itself (when auto-load is on) while the page
 * is already shown, and its buttons refresh only this region. The region is rendered again by React because the early-buyer
 * table holds buttons that must stay alive.
 */
export function SavedTokenReads(p: Props) {
  const live = isLive(p.flags);
  return (
    <>
    <LiveLinks />
    <LiveRegion id="reads" mode="router" className="space-y-4">
      {isEvmChain(p.chain) ? (
        <>
          <Defer live={live} title="Contract checks"><EvmRiskCard chain={p.chain} tokenId={p.tokenId} token={p.address} again={p.flags.risk === "again"} /></Defer>
          <Defer live={live} title="GoPlus token report"><GoPlusCard chain={p.chain} tokenId={p.tokenId} token={p.address} again={p.flags.goplus === "again"} /></Defer>
          <Defer live={live} title="Early buyers"><Launch {...p} /></Defer>
        </>
      ) : null}
      <Defer live={live} title="Pool analysis">{p.group && p.group.length > 1 ? <PoolGroupAnalysis members={p.group} currentTokenId={p.tokenId} history={p.history ?? []} /> : <PoolAnalysis chain={p.chain} address={p.address} history={p.history} />}</Defer>
      <Defer live={live} title="Big holders"><Holders {...p} /></Defer>
    </LiveRegion>
    </>
  );
}
