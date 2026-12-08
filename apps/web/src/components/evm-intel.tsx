import Link from "next/link";
import { NATIVE_SYMBOL, computePortfolio, explorerTxUrl, shortAddress, type EvmChain } from "@smia/shared";
import { checkEvmBuyersAction } from "@/app/tokens/evm-actions";
import { loadEvmMoney, loadEvmRisk } from "@/lib/evm-intel";
import { launchOf } from "@/lib/cached-reads";
import { holderShares } from "@/lib/holders";
import { formatAmount, formatDateTime, formatSigned } from "@/lib/format";
import { getRepository } from "@/lib/repository";
import { ProfileLink } from "./profile-link";
import { QuickAdd } from "./quick-add";
import { ReloadForm } from "./reload-form";
import { Badge } from "./ui";
import { T } from "./t";

/** When a stored result was read, with the way to read it again. */
function ReadAt({ at, saved, again }: { at: string; saved: boolean; again: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
      <span><T s={saved ? "Saved result, read" : "Read"} /> {formatDateTime(at)}</span>
      <a className="underline" data-live href={again}><T s={"Search again"} /></a>
      {saved ? null : <span className="text-warn"><T s={"Not saved: apply database migration 0033."} /></span>}
    </p>
  );
}

const Unavailable = () => <p className="text-sm text-muted"><T s={"Not available: it needs live mode, the chain's Alchemy key and remaining daily budget."} /></p>;

export async function EvmRiskCard({ chain, tokenId, token, again = false }: { chain: EvmChain; tokenId: string; token: string; again?: boolean }) {
  const stored = await loadEvmRisk(chain, token, again);
  const r = stored?.data;
  const row = (label: string, warn: boolean, yes: string, no: string) => <li className="flex justify-between gap-3"><span><T s={label} /></span><Badge tone={warn ? "warn" : "neutral"}><T s={warn ? yes : no} /></Badge></li>;
  return (
    <section className="card card-pad space-y-2" aria-labelledby="er-h">
      <h2 id="er-h" className="text-sm font-semibold"><T s={"Contract checks"} /></h2>
      {!r ? <Unavailable /> : !r.isContract ? <p className="text-sm text-warn"><T s={"This address has no contract code on this chain."} /></p> : (
        <ul className="space-y-1 text-sm">
          {row("Owner still has control", r.owner === "held", "yes", r.owner === "renounced" ? "renounced" : "no owner function")}
          {row("Upgradeable proxy", r.proxy, "yes", "not seen")}
          {row("Mint function", r.canMint, "present", "not seen")}
          {row("Pause function", r.canPause, "present", "not seen")}
        </ul>
      )}
      <p className="text-xs text-muted"><T s={"Read from the contract. This is not a honeypot test or a safety verdict."} /></p>
      {stored ? <ReadAt at={stored.observedAt} saved={stored.saved} again={`/tokens/${tokenId}?risk=again`} /> : null}
    </section>
  );
}

export async function EvmLaunchPanel({ chain, tokenId, token, show, again = false }: { chain: EvmChain; tokenId: string; token: string; show: boolean; again?: boolean }) {
  // A stored result is shown without being asked for: it costs nothing.
  const stored = await launchOf(chain, token, show, again);
  if (!stored && !show && !again) {
    return (
      <section className="card card-pad space-y-2">
        <a className="btn btn-primary" data-live href={`/tokens/${tokenId}?buyers=1`}><T s={"Find early buyers"} /></a>
        <p className="text-xs text-muted"><T s={"Reads the token's first transfers; uses up to about 35 calls of today's budget."} /></p>
      </section>
    );
  }
  const l = stored?.data;
  if (!l) return <section className="card card-pad"><Unavailable /></section>;
  const repo = await getRepository();
  const saved = await repo.lookupWallets(chain, l.buyers.map((b) => b.address));
  const results = new Map(await Promise.all([...saved].map(async ([address, w]) => {
    const p = computePortfolio(await repo.listTrades(w.id, 2000)).positions.find((x) => x.tokenMint === token);
    return [address, p] as const;
  })));
  const holders = await holderShares(chain, token);
  const funder = new Map(l.funderOf);
  const group = new Set(l.groups.flatMap((g) => g.wallets));
  return (
    <section className="card card-pad space-y-3" aria-labelledby="eb-h">
      <h2 id="eb-h" className="text-sm font-semibold"><T s={"Early buyers"} /> ({l.buyers.length})</h2>
      <ReadAt at={stored.observedAt} saved={stored.saved} again={`/tokens/${tokenId}?buyers=again`} />
      {l.firstMintTo ? <p className="text-sm"><T s={"First receiver of the minted supply (possibly the dev, not proof)"} />: <Link className="break-all font-mono text-xs text-accent hover:underline" href={`/search?q=${l.firstMintTo}`}>{l.firstMintTo}</Link></p> : null}
      {l.poolGuessed ? <p className="text-xs text-warn"><T s={"The market address was guessed from the transfers; check these buyers in the explorer."} /></p> : null}
      {l.groups.length ? (
        <div className="rounded-lg border border-warn/40 p-2 text-sm">
          <p className="font-medium"><T s={"Early buyers funded first by the same address"} /></p>
          {l.groups.map((g) => <p key={g.funder} className="font-mono text-xs"><Link className="text-accent hover:underline" href={`/search?q=${g.funder}`}>{shortAddress(g.funder, 6, 6)}</Link> → {g.wallets.map((w) => <span key={w}><Link className="text-accent hover:underline" href={`/search?q=${w}`}>{shortAddress(w, 4, 4)}</Link>{" "}</span>)}</p>)}
          <p className="text-xs text-muted"><T s={"An inference only: an exchange wallet funds many unrelated people."} /></p>
        </div>
      ) : null}
      {l.buyers.length ? (
        <>
          <ReloadForm action={checkEvmBuyersAction}>
            <input type="hidden" name="id" value={tokenId} />
            <button className="btn"><T s={"Check results of the first 5 buyers"} /></button>
          </ReloadForm>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line">
                <th className="th">#</th><th className="th"><T s={"Wallet"} /></th><th className="th"><T s={"Time"} /></th><th className="th text-right"><T s={"Amount"} /></th><th className="th text-right"><T s={"Realized on this token"} /></th><th className="th">Tx</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {l.buyers.map((b) => {
                  const p = results.get(b.address);
                  const w = saved.get(b.address);
                  return (
                    <tr key={b.address}>
                      <td className="td">{b.rank}</td>
                      <td className="td">
                        {w ? <Link className="font-mono underline" href={`/wallets/${w.id}`}>{w.displayLabel ?? shortAddress(b.address, 6, 6)}</Link> : <><QuickAdd chain={chain} address={b.address} mode="wallet" label={shortAddress(b.address, 6, 6)} /> <ProfileLink chain={chain} address={b.address} /></>}
                        {b.address in holders ? <Badge tone="accent"><T s={"big holder"} />{holders[b.address] === null ? "" : ` ${holders[b.address]}%`}</Badge> : null}
                        {group.has(b.address) ? <Badge tone="warn"><T s={"shared funder"} /></Badge> : null}
                        {funder.get(b.address) === l.firstMintTo ? <Badge tone="warn"><T s={"funded by first mint receiver"} /></Badge> : null}
                      </td>
                      <td className="td whitespace-nowrap text-muted">{b.at ? formatDateTime(b.at) : `#${b.block}`}</td>
                      <td className="td text-right tabular-nums">{formatAmount(b.amount)}</td>
                      <td className="td text-right tabular-nums">
                        {p && (p.realized.NATIVE.cost > 0 || p.realized.USD.cost > 0)
                          ? [p.realized.NATIVE.cost > 0 ? `${formatSigned(p.realized.NATIVE.pnl)} ${NATIVE_SYMBOL[chain]}` : null, p.realized.USD.cost > 0 ? `${formatSigned(p.realized.USD.pnl, 2)} USD` : null].filter(Boolean).join(" · ")
                          : "—"}
                      </td>
                      <td className="td"><a className="text-accent hover:underline" href={explorerTxUrl(chain, b.hash)} target="_blank" rel="noopener noreferrer">↗</a></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : <p className="text-sm text-muted"><T s={"No buys could be read from the first transfers."} /></p>}
    </section>
  );
}

export async function EvmMoneyPanel({ chain, walletId, address, show, again = false }: { chain: EvmChain; walletId: string; address: string; show: boolean; again?: boolean }) {
  const stored = await loadEvmMoney(chain, address, { read: show, again });
  const m = stored?.data ?? null;
  const repo = await getRepository();
  const saved = m ? await repo.lookupWallets(chain, m.parties.map((p) => p.address)) : new Map<string, { id: string; displayLabel: string | null }>();
  const who = (a: string) => {
    const w = saved.get(a);
    return w ? <Link className="font-mono underline" href={`/wallets/${w.id}`}>{w.displayLabel ?? shortAddress(a, 6, 6)}</Link> : <><QuickAdd chain={chain} address={a} mode="wallet" label={shortAddress(a, 6, 6)} /> <ProfileLink chain={chain} address={a} /></>;
  };
  return (
    <section className="card card-pad lg:col-span-3 space-y-2" aria-labelledby="em-h">
      <h2 id="em-h" className="text-sm font-semibold"><T s={"Money trail"} /></h2>
      {!m && !show && !again ? <Link className="btn" href={`/wallets/${walletId}?money=1`}><T s={"Trace the money"} /></Link> : !m ? <Unavailable /> : (
        <>
          <ReadAt at={stored!.observedAt} saved={stored!.saved} again={`/wallets/${walletId}?money=again`} />
          {m.first ? <div className="flex flex-wrap items-center gap-2 text-sm"><span><T s={"First funding"} />:</span>{who(m.first.from)}<span className="text-muted">{formatAmount(m.first.amount)} {NATIVE_SYMBOL[chain]}{m.first.at ? ` · ${formatDateTime(m.first.at)}` : ""}</span></div> : <p className="text-sm text-muted"><T s={"No direct incoming transfer was found."} /></p>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead><tr className="border-b border-line"><th className="th"><T s={"Counterparty"} /></th><th className="th text-right"><T s={"Sent to them"} /></th><th className="th text-right"><T s={"Received from them"} /></th><th className="th text-right"><T s={"Transfers"} /></th></tr></thead>
              <tbody className="divide-y divide-line">
                {m.parties.map((p) => <tr key={p.address}><td className="td">{who(p.address)}</td><td className="td text-right tabular-nums">{formatAmount(p.out)}</td><td className="td text-right tabular-nums">{formatAmount(p.in)}</td><td className="td text-right">{p.count}</td></tr>)}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">{NATIVE_SYMBOL[chain]} <T s={"direct transfers only; token and internal transfers are not followed."} />{m.truncated ? " (500+)" : ""}</p>
        </>
      )}
    </section>
  );
}
