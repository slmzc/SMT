import { loadActivity, loadMoved } from "@/lib/activity";
import { MovedFinder } from "@/components/moved-finder";
import { ActivityBadge } from "@/components/activity-badge";
import { OperatorList } from "@/components/operator-list";
import { loadOperators } from "@/lib/operators";
import { loadDevs } from "@/lib/dev-intel";
import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { CHAINS, CHAIN_NAMES, GRADE_TEXT, TEAM_RULE, WINNER_RULE, shortAddress, type Chain, type TraderGrade } from "@smia/shared";
import { WinnerMap, type WinnerLink } from "@/components/winner-map";
import { TokenCard } from "@/components/token-card";
import { ChainMark, ChainTag } from "@/components/chain-tag";
import { EvmWinnerSection } from "@/components/evm-winners";
import { loadEvmWinners } from "@/lib/evm-winners";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { loadWinnerIntel } from "@/lib/winner-intel";
import { NetworkGraph } from "@/components/network-graph";
import { QuickAdd } from "@/components/quick-add";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Winning wallets" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TONE: Record<TraderGrade, "good" | "info" | "neutral" | "bad"> = { consistent: "good", repeat: "good", single: "info", "fast-bot": "bad", "net-loss": "bad", thin: "neutral" };

const SORTS = { sol: "Most SOL gained", wins: "Most tokens won", roi: "Biggest % gain" } as const;
type Sort = keyof typeof SORTS;

export default async function WinnersPage({ searchParams }: { searchParams: Promise<{ sort?: string; bots?: string; chain?: string }> }) {
  const { sort: asked, bots, chain: askedChain } = await searchParams;
  const chain = CHAINS.find((c) => c === askedChain) as Chain | undefined;
  const hideBots = bots === "hide";
  const sort: Sort = asked && Object.hasOwn(SORTS, asked) ? (asked as Sort) : "sol";
  const { winnerEvents: events, lookup, names: tokens, records, teams, teamOf, next, nameOf, hubCount, checked } = await loadWinnerIntel();
  const links: WinnerLink[] = events.flatMap((e) => {
    const mint = String(e.event.metadata?.mint ?? "");
    if (!mint || lookup.get(e.address)?.status === "excluded" || (hideBots && records.get(e.address)?.grade === "fast-bot")) return [];
    const roi = Number(e.event.metadata?.roiPct);
    return [{ wallet: e.address, walletId: e.walletId, walletLabel: lookup.get(e.address)?.displayLabel ?? shortAddress(e.address, 5, 5), mint, tokenLabel: tokens.get(mint)?.symbol ?? shortAddress(mint, 4, 4), logoUrl: tokens.get(mint)?.logoUrl ?? null, roi: Number.isFinite(roi) ? roi : null }];
  });
  const byWallet = new Map<string, WinnerLink[]>();
  for (const l of links) byWallet.set(l.wallet, [...(byWallet.get(l.wallet) ?? []), l]);
  // Every list runs from the largest to the smallest; wallets with no figure come last.
  for (const list of byWallet.values()) list.sort((a, b) => (b.roi ?? 0) - (a.roi ?? 0));
  const gain = (list: WinnerLink[]) => records.get(list[0]!.wallet)?.netSol ?? -Infinity;
  const best = (list: WinnerLink[]) => list[0]!.roi ?? 0;
  const by: Record<Sort, (a: WinnerLink[], b: WinnerLink[]) => number> = {
    sol: (a, b) => gain(b) - gain(a) || b.length - a.length,
    wins: (a, b) => b.length - a.length || gain(b) - gain(a),
    roi: (a, b) => best(b) - best(a) || gain(b) - gain(a),
  };
  const ranked = [...byWallet.values()].sort((a, b) => by[sort](a, b) || a[0]!.wallet.localeCompare(b[0]!.wallet));
  const activity = await loadActivity(ranked.slice(0, 100).map((l) => ({ address: l[0]!.wallet, walletId: l[0]!.walletId })));
  const moved = await loadMoved();
  const stopped = ranked.filter((l) => ["quiet", "unchecked"].includes(activity.get(l[0]!.wallet)?.state ?? ""));
  const devs = (await loadDevs()).byAddress;
  const ops = await loadOperators([...lookup.keys()]);
  const found = new Map(events.map((e) => [e.address, e.event.seenAt]));
  const evm = await loadEvmWinners();
  const showSolana = !chain || chain === "solana";
  // "All" lists EVM chains that have wallets to judge; a chosen chain is shown even when empty.
  const evmShown = evm.filter((d) => (chain ? d.chain === chain : d.checked > 0 || d.failed));
  const counts = new Map<Chain, number>([["solana", ranked.length], ...evm.map((d) => [d.chain, d.rows.length] as const)]);
  const keep = `${hideBots ? "&bots=hide" : ""}${chain ? `&chain=${chain}` : ""}`;

  return (
    <>
      <PageHeader title={<T s={"Winning wallets"} />} subtitle={<T s={"Wallets with a large realized gain, on every chain, and the tokens each one made it on."} />} actions={<LiveRefresh seconds={60} />} />
      <div className="mb-4">
        <Notice tone="neutral" title={<T s={"What “winner” means here"} />}>
          A sale at least {WINNER_RULE.minRoiPct}% above cost with a gain of at least {WINNER_RULE.minSol} SOL (or ${WINNER_RULE.minUsd}; on EVM chains {WINNER_RULE.minNative} ETH / BNB), calculated from partial history without fees. One win can be luck, even a very early buy; look for wins on several tokens, counted together with the main wallet behind them. The badge beside each wallet grades its whole loaded record. Lists run from the largest to the smallest. It is not advice and says nothing about the future.
        </Notice>
      </div>
      <nav aria-label="Filter by chain" className="mb-4 flex flex-wrap gap-1.5">
        <Link scroll={false} aria-current={chain ? undefined : "true"} className={`btn ${chain ? "" : "btn-primary"}`} href={`/winners?sort=${sort}${hideBots ? "&bots=hide" : ""}`}><T s={"All"} /> <span className="text-xs opacity-70">{[...counts.values()].reduce((a, b) => a + b, 0)}</span></Link>
        {CHAINS.map((c) => (
          <Link key={c} scroll={false} aria-current={c === chain ? "true" : undefined} className={`btn gap-1.5 ${c === chain ? "btn-primary" : ""}`} href={`/winners?sort=${sort}&chain=${c}${hideBots ? "&bots=hide" : ""}`}>
            <ChainMark chain={c} />{CHAIN_NAMES[c]} <span className="text-xs opacity-70">{counts.get(c) ?? 0}</span>
          </Link>
        ))}
      </nav>
      {showSolana && ranked.length === 0 && (chain || evmShown.length === 0) ? (
        <EmptyState title={<T s={"No winning wallets yet"} />}>Add a token on the <Link className="underline" href="/tokens"><T s={"Token Intelligence"} /></Link> page; its early buyers are analyzed automatically.</EmptyState>
      ) : showSolana && ranked.length ? (
        <div className="space-y-4">
          {next.length ? (
            <section className="card card-pad">
              <h2 className="text-sm font-semibold"><T s={"Where to look next"} /></h2>
              <p className="mb-2 text-xs text-muted"><T s={"Tokens that two or more winning wallets also bought and that are not analyzed yet. Analyzing them is the quickest way to find more of the same network."} /></p>
              <ul className="divide-y divide-line">
                {next.map((n) => (
                  <li key={n.mint} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <TokenCard chain="solana" address={n.mint} identity={tokens.get(n.mint)} />
                      <Badge tone="info">{n.wallets.length} winners bought it</Badge>
                      <span className="text-xs text-muted">{n.wallets.slice(0, 4).map(nameOf).join(", ")}{n.wallets.length > 4 ? "…" : ""}</span>
                    </span>
                    <QuickAdd chain="solana" address={n.mint} mode="token-analyze" label="Add and find winners" />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="card card-pad space-y-2">
            <h2 className="text-sm font-semibold"><T s={"Main wallets behind the buyers"} /></h2>
            <p className="text-xs text-muted"><T s={"Large traders often send money to other wallets and buy from those. A main wallet and the wallets it paid are judged together, and a token two of them won counts once. One win proves little. Watching a main wallet follows every new wallet it pays. Inference from transfers, not proof of one owner."} /></p>
            <OperatorList operators={ops.operators} watched={ops.watched} byGain />
          </section>

          <section className="card card-pad">
            <h2 className="text-sm font-semibold"><T s={"Wallets that act as one team"} /></h2>
            <p className="mb-3 text-xs text-muted">
              Checked {checked} early buyers and winners. A pair is joined when money moved between them or they share a funder or collector, or when they bought two or more tokens within {TEAM_RULE.coBuySeconds} seconds of each other.
              Exchanges and addresses that touch more than {TEAM_RULE.hubWallets} wallets{hubCount ? ` (${hubCount} found)` : ""} link nobody. This is an inference, not proof of one owner.
            </p>
            {teams.length === 0 ? <p className="text-sm text-muted"><T s={"No team found in the loaded data."} /></p> : (
              <div className="space-y-4">
                {teams.map((team, i) => (
                  <div key={team.members[0]} className="rounded-lg border border-line p-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold">Team {i + 1}</h3>
                      <Badge tone={team.level === "strong" ? "good" : "info"}>{team.level === "strong" ? "strong evidence" : "likely"}</Badge>
                      <Badge>{team.members.length} wallets · {team.winners} with wins</Badge>
                    </div>
                    <NetworkGraph network={team.view.network} info={team.view.info} showLegend={false} />
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer font-medium"><T s={"Why are they one team?"} /></summary>
                      <ul className="mt-2 space-y-2">
                        {team.pairs.slice(0, 12).map((p) => (
                          <li key={`${p.a}${p.b}`}>
                            <span className="font-mono text-xs font-semibold">{nameOf(p.a)} ↔ {nameOf(p.b)}</span>
                            <ul className="list-disc pl-5">{p.clues.map((c) => <li key={c.kind}>{c.text}</li>)}</ul>
                          </li>
                        ))}
                      </ul>
                      {team.pairs.length > 12 ? <p className="text-xs text-muted">{team.pairs.length - 12} more pairs not listed.</p> : null}
                    </details>
                  </div>
                ))}
              </div>
            )}
          </section>

          {stopped.length ? (
            <section className="card card-pad space-y-2" aria-labelledby="quiet-h">
              <h2 id="quiet-h" className="text-sm font-semibold"><T s={"Winners with no recent trade: they may have moved"} /></h2>
              <p className="text-xs text-muted"><T s={"No stored trade for much longer than usual (“not checked lately” means the history has not been read again since). Traders often leave a wallet and carry on from a new one, so an old record does not mean the wallet is still the one to watch. The button reads its latest history, follows its money up to 3 steps and follows the likely new wallets. It uses provider calls from today's budget."} /></p>
              <ul className="divide-y divide-line">
                {stopped.slice(0, 20).map((list) => {
                  const w = list[0]!;
                  return (
                    <li key={w.wallet} className="space-y-1.5 py-2">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Link className="font-mono font-semibold underline" href={`/wallets/${w.walletId}`}>{w.walletLabel}</Link>
                        <Badge>{list.length} token{list.length > 1 ? "s" : ""} won</Badge>
                        <ActivityBadge status={activity.get(w.wallet)} />
                      </div>
                      <MovedFinder address={w.wallet} known={moved.get(w.wallet) ?? []} />
                    </li>
                  );
                })}
              </ul>
              {stopped.length > 20 ? <p className="text-xs text-muted">{stopped.length - 20} more: open them from the list below.</p> : null}
            </section>
          ) : null}

          <section className="card card-pad"><h2 className="mb-2 text-sm font-semibold"><T s={"Who won on what"} /></h2><WinnerMap links={links} devs={[...devs.keys()]} /></section>
          <section className="card card-pad">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold">{ranked.length} wallets · largest first <ChainTag chain="solana" /></h2>
              <nav aria-label="Sort wallets" className="flex flex-wrap gap-1">
                {(Object.keys(SORTS) as Sort[]).map((k) => <Link key={k} scroll={false} aria-current={k === sort ? "true" : undefined} className={`btn ${k === sort ? "btn-primary" : ""}`} href={`/winners?sort=${k}${keep}`}>{SORTS[k]}</Link>)}
                <Link scroll={false} aria-pressed={hideBots} className={`btn ${hideBots ? "btn-primary" : ""}`} href={`/winners?sort=${sort}${hideBots ? "" : "&bots=hide"}${chain ? `&chain=${chain}` : ""}`} title="Wallets that usually sell within a minute of buying"><T s={"Hide fast bots"} /></Link>
              </nav>
            </div>
            <ul className="divide-y divide-line">
              {ranked.slice(0, 100).map((list) => {
                const w = list[0]!;
                const r = records.get(w.wallet);
                const team = teamOf.get(w.wallet);
                return (
                  <li key={w.wallet} className="py-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Link className="font-mono font-semibold underline" href={`/wallets/${w.walletId}`}>{w.walletLabel}</Link>
                      <Badge tone={list.length > 1 ? "good" : "neutral"}>{list.length} token{list.length > 1 ? "s" : ""} won</Badge>
                      {r ? <Badge tone={TONE[r.grade]} title={GRADE_TEXT[r.grade].help}>{GRADE_TEXT[r.grade].label}</Badge> : null}
                      {ops.trails.has(w.wallet) ? <Badge tone="accent" title="Paid by this wallet before buying (inferred)">← <Link href={`/search?q=${ops.trails.get(w.wallet)!.main}`} className="underline">{shortAddress(ops.trails.get(w.wallet)!.main, 4, 4)}</Link></Badge> : null}
                      {devs.has(w.wallet) ? <Badge tone="warn" title="Created an analyzed token (inferred)">★ DEV</Badge> : null}
                      <ActivityBadge status={activity.get(w.wallet)} />
                      {team ? <Badge tone="warn" title="Its wins may not be independent of the other team members">team {team}</Badge> : null}
                      <Link className="text-xs underline" href={`/entity/${w.wallet}`}><T s={"profile"} /></Link>
                      <span className="text-xs text-muted">last detected {formatDateTime(found.get(w.wallet)!)}</span>
                    </div>
                    {r && r.closed ? (
                      <p className="mt-1 text-xs text-muted">
                        {r.closed} closed token(s) · {Math.round(r.winRate!)}% ended higher
                        {r.netSol !== null ? ` · net ${r.netSol >= 0 ? "+" : ""}${r.netSol.toFixed(2)} SOL` : ""}
                        {r.medianHoldMinutes !== null ? ` · typical hold ${r.medianHoldMinutes < 90 ? `${Math.round(r.medianHoldMinutes)} min` : `${(r.medianHoldMinutes / 60).toFixed(1)} h`}` : ""}
                      </p>
                    ) : null}
                    <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {list.map((l) => (
                        <li key={l.mint} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-2 text-sm">
                          <TokenCard chain="solana" address={l.mint} identity={tokens.get(l.mint)} />
                          {l.roi !== null ? <span className="shrink-0 font-semibold tabular-nums text-good">+{Math.round(l.roi)}%</span> : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      ) : null}
      {evmShown.length ? (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted"><T s={"EVM winners come from the stored trades of your EVM wallets (added by you, or checked as early buyers). Main-wallet grouping and teams on this page are Solana only; see Clusters for EVM."} /></p>
            {showSolana && ranked.length ? null : (
              <nav aria-label="Sort EVM wallets" className="flex flex-wrap gap-1">
                {([["sol", "Most coin gained"], ["wins", "Most tokens won"], ["roi", "Biggest % gain"]] as const).map(([k, label]) => <Link key={k} scroll={false} aria-current={k === sort ? "true" : undefined} className={`btn ${k === sort ? "btn-primary" : ""}`} href={`/winners?sort=${k}${keep}`}>{label}</Link>)}
                <Link scroll={false} aria-pressed={hideBots} className={`btn ${hideBots ? "btn-primary" : ""}`} href={`/winners?sort=${sort}${hideBots ? "" : "&bots=hide"}${chain ? `&chain=${chain}` : ""}`}><T s={"Hide fast bots"} /></Link>
              </nav>
            )}
          </div>
          {evmShown.map((d) => <EvmWinnerSection key={d.chain} data={d} sort={sort} hideBots={hideBots} />)}
        </div>
      ) : null}
    </>
  );
}
