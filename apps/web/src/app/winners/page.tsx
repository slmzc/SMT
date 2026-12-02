import { OperatorList } from "@/components/operator-list";
import { loadOperators } from "@/lib/operators";
import { loadDevs } from "@/lib/dev-intel";
import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { GRADE_TEXT, TEAM_RULE, WINNER_RULE, gradeRank, shortAddress, type TraderGrade } from "@smia/shared";
import { WinnerMap, type WinnerLink } from "@/components/winner-map";
import { TokenLabel } from "@/components/token-label";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { loadWinnerIntel } from "@/lib/winner-intel";
import { NetworkGraph } from "@/components/network-graph";
import { QuickAdd } from "@/components/quick-add";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Winning wallets" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TONE: Record<TraderGrade, "good" | "info" | "neutral" | "bad"> = { consistent: "good", repeat: "good", single: "info", "fast-bot": "bad", "net-loss": "bad", thin: "neutral" };

export default async function WinnersPage() {
  const { winnerEvents: events, lookup, names: tokens, records, teams, teamOf, next, nameOf, hubCount, checked } = await loadWinnerIntel();
  const links: WinnerLink[] = events.flatMap((e) => {
    const mint = String(e.event.metadata?.mint ?? "");
    if (!mint || lookup.get(e.address)?.status === "excluded") return [];
    const roi = Number(e.event.metadata?.roiPct);
    return [{ wallet: e.address, walletId: e.walletId, walletLabel: lookup.get(e.address)?.displayLabel ?? shortAddress(e.address, 5, 5), mint, tokenLabel: tokens.get(mint)?.symbol ?? shortAddress(mint, 4, 4), roi: Number.isFinite(roi) ? roi : null }];
  });
  const byWallet = new Map<string, WinnerLink[]>();
  for (const l of links) byWallet.set(l.wallet, [...(byWallet.get(l.wallet) ?? []), l]);
  const rank = (list: WinnerLink[]) => gradeRank(records.get(list[0]!.wallet)?.grade ?? "thin");
  const ranked = [...byWallet.values()].sort((a, b) => rank(a) - rank(b) || b.length - a.length || a[0]!.wallet.localeCompare(b[0]!.wallet));
  const devs = (await loadDevs()).byAddress;
  const ops = await loadOperators([...lookup.keys()]);
  const found = new Map(events.map((e) => [e.address, e.event.seenAt]));

  return (
    <>
      <PageHeader title="Winning wallets" subtitle="Wallets found by analyzing tokens, and the tokens each one made a large realized gain on." actions={<LiveRefresh seconds={60} />} />
      <div className="mb-4">
        <Notice tone="neutral" title="What “winner” means here">
          A sale at least {WINNER_RULE.minRoiPct}% above cost with a gain of at least {WINNER_RULE.minSol} SOL (or ${WINNER_RULE.minUsd}), calculated from partial history without fees. One win can be luck, even a very early buy; look for wins on several tokens, counted together with the main wallet behind them. The badge beside each wallet grades its whole loaded record, and the list is ordered by it. It is not advice and says nothing about the future.
        </Notice>
      </div>
      {ranked.length === 0 ? (
        <EmptyState title="No winning wallets yet">Add a token on the <Link className="underline" href="/tokens">Token Intelligence</Link> page; its early buyers are analyzed automatically.</EmptyState>
      ) : (
        <div className="space-y-4">
          {next.length ? (
            <section className="card card-pad">
              <h2 className="text-sm font-semibold">Where to look next</h2>
              <p className="mb-2 text-xs text-muted">Tokens that two or more winning wallets also bought and that are not analyzed yet. Analyzing them is the quickest way to find more of the same network.</p>
              <ul className="divide-y divide-line">
                {next.map((n) => (
                  <li key={n.mint} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <TokenLabel mint={n.mint} tokens={tokens} />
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
            <h2 className="text-sm font-semibold">Main wallets behind the buyers</h2>
            <p className="text-xs text-muted">
              Large traders often send money to other wallets and buy from those. A main wallet and the wallets it paid are judged together, and a token two of them won counts once.
              One win proves little. Watching a main wallet follows every new wallet it pays. Inference from transfers, not proof of one owner.
            </p>
            <OperatorList operators={ops.operators} watched={ops.watched} />
          </section>

          <section className="card card-pad">
            <h2 className="text-sm font-semibold">Wallets that act as one team</h2>
            <p className="mb-3 text-xs text-muted">
              Checked {checked} early buyers and winners. A pair is joined when money moved between them or they share a funder or collector, or when they bought two or more tokens within {TEAM_RULE.coBuySeconds} seconds of each other.
              Exchanges and addresses that touch more than {TEAM_RULE.hubWallets} wallets{hubCount ? ` (${hubCount} found)` : ""} link nobody. This is an inference, not proof of one owner.
            </p>
            {teams.length === 0 ? <p className="text-sm text-muted">No team found in the loaded data.</p> : (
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
                      <summary className="cursor-pointer font-medium">Why are they one team?</summary>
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

          <section className="card card-pad"><h2 className="mb-2 text-sm font-semibold">Who won on what</h2><WinnerMap links={links} devs={[...devs.keys()]} /></section>
          <section className="card card-pad">
            <h2 className="mb-2 text-sm font-semibold">{ranked.length} wallets</h2>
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
                      {ops.trails.has(w.wallet) ? <Badge tone="accent" title="Paid by this wallet before buying (inferred)">← {shortAddress(ops.trails.get(w.wallet)!.main, 4, 4)}</Badge> : null}
                      {devs.has(w.wallet) ? <Badge tone="warn" title="Created an analyzed token (inferred)">★ DEV</Badge> : null}
                      {team ? <Badge tone="warn" title="Its wins may not be independent of the other team members">team {team}</Badge> : null}
                      <span className="text-xs text-muted">last detected {formatDateTime(found.get(w.wallet)!)}</span>
                    </div>
                    {r && r.closed ? (
                      <p className="mt-1 text-xs text-muted">
                        {r.closed} closed token(s) · {Math.round(r.winRate!)}% ended higher
                        {r.netSol !== null ? ` · net ${r.netSol >= 0 ? "+" : ""}${r.netSol.toFixed(2)} SOL` : ""}
                        {r.medianHoldMinutes !== null ? ` · typical hold ${r.medianHoldMinutes < 90 ? `${Math.round(r.medianHoldMinutes)} min` : `${(r.medianHoldMinutes / 60).toFixed(1)} h`}` : ""}
                      </p>
                    ) : null}
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {list.map((l) => (
                        <li key={l.mint} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                          <TokenLabel mint={l.mint} tokens={tokens} compact />
                          {l.roi !== null ? <span className="text-good">+{Math.round(l.roi)}%</span> : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}
