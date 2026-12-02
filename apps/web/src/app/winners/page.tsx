import type { Metadata } from "next";
import Link from "next/link";
import { WINNER_RULE, WINNER_SOURCE, shortAddress } from "@smia/shared";
import { WinnerMap, type WinnerLink } from "@/components/winner-map";
import { TokenLabel } from "@/components/token-label";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { getRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Winning wallets" };
export const dynamic = "force-dynamic";

export default async function WinnersPage() {
  const repo = await getRepository();
  const events = await repo.listDiscoveryEvents({ sources: [WINNER_SOURCE], limit: 2000 });
  const mints = events.map((e) => String(e.event.metadata?.mint ?? "")).filter(Boolean);
  const tokens = await getTokenNames(mints);
  const lookup = await repo.lookupWallets("solana", [...new Set(events.map((e) => e.address))]);
  const links: WinnerLink[] = events.flatMap((e) => {
    const mint = String(e.event.metadata?.mint ?? "");
    if (!mint || lookup.get(e.address)?.status === "excluded") return [];
    const roi = Number(e.event.metadata?.roiPct);
    return [{ wallet: e.address, walletId: e.walletId, walletLabel: lookup.get(e.address)?.displayLabel ?? shortAddress(e.address, 5, 5), mint, tokenLabel: tokens.get(mint)?.symbol ?? shortAddress(mint, 4, 4), roi: Number.isFinite(roi) ? roi : null }];
  });
  const byWallet = new Map<string, WinnerLink[]>();
  for (const l of links) byWallet.set(l.wallet, [...(byWallet.get(l.wallet) ?? []), l]);
  const ranked = [...byWallet.values()].sort((a, b) => b.length - a.length || a[0]!.wallet.localeCompare(b[0]!.wallet));
  const found = new Map(events.map((e) => [e.address, e.event.seenAt]));

  return (
    <>
      <PageHeader title="Winning wallets" subtitle="Wallets found by analyzing tokens, and the tokens each one made a large realized gain on." />
      <div className="mb-4">
        <Notice tone="neutral" title="What “winner” means here">
          A sale at least {WINNER_RULE.minRoiPct}% above cost with a gain of at least {WINNER_RULE.minSol} SOL (or ${WINNER_RULE.minUsd}), calculated from partial history without fees. One win can be luck; look for wallets with several. It is not advice and says nothing about the future.
        </Notice>
      </div>
      {ranked.length === 0 ? (
        <EmptyState title="No winning wallets yet">Add a token on the <Link className="underline" href="/tokens">Token Intelligence</Link> page; its early buyers are analyzed automatically.</EmptyState>
      ) : (
        <div className="space-y-4">
          <section className="card card-pad"><h2 className="mb-2 text-sm font-semibold">Who won on what</h2><WinnerMap links={links} /></section>
          <section className="card card-pad">
            <h2 className="mb-2 text-sm font-semibold">{ranked.length} wallets</h2>
            <ul className="divide-y divide-line">
              {ranked.slice(0, 100).map((list) => {
                const w = list[0]!;
                return (
                  <li key={w.wallet} className="py-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Link className="font-mono font-semibold underline" href={`/wallets/${w.walletId}`}>{w.walletLabel}</Link>
                      <Badge tone={list.length > 1 ? "good" : "neutral"}>{list.length > 1 ? `repeat winner · ${list.length} tokens` : "1 token"}</Badge>
                      <span className="text-xs text-muted">last detected {formatDateTime(found.get(w.wallet)!)}</span>
                    </div>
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
