import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { explorerUrl, isValidAddress, normalizeAddress, shortAddress, type TokenIdentity } from "@smia/shared";
import { TokenLabel } from "@/components/token-label";
import { SearchBox } from "@/components/search-box";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { getRepository, getTokenIdentityRepository, getTokenRepository, getWalletMonitorRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Search" };
export const dynamic = "force-dynamic";

async function safe<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

export default async function SearchPage({ searchParams }: { searchParams?: Promise<{ q?: string | string[] }> }) {
  const raw = (await searchParams)?.q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 100) ?? "";
  if (!q) {
    return (
      <>
        <PageHeader title="Search" subtitle="Paste a wallet or token address, or type a token or wallet name." />
        <SearchBox />
      </>
    );
  }

  const solana = isValidAddress("solana", q);
  const chain = solana ? "solana" : isValidAddress("ethereum", q) ? "ethereum" : null;

  if (chain) {
    const address = normalizeAddress(chain, q);
    const repo = await getRepository();
    for (const c of chain === "solana" ? (["solana"] as const) : (["ethereum", "base", "bnb"] as const)) {
      const w = await repo.findWallet(c, address);
      if (w) redirect(`/wallets/${w.id}`);
    }
    const tokens = await safe(async () => (await (await getTokenRepository()).listTokens({ q: address, status: "all", pageSize: 5 })).items, []);
    const token = tokens.find((t) => t.address === address);
    if (token) redirect(`/tokens/${token.id}`);

    const names = solana ? await getTokenNames([address]) : new Map<string, TokenIdentity>();
    const identity = names.get(address);
    const events = solana ? await safe(async () => (await (await getWalletMonitorRepository()).listEvents({ limit: 500 })).filter((e) => e.tokenMint === address).slice(0, 20), []) : [];
    const isToken = Boolean(identity?.symbol || identity?.name);
    return (
      <>
        <PageHeader title={isToken ? `Token ${identity!.symbol ?? identity!.name}` : "Address"} subtitle={<span className="break-all font-mono">{address}</span>} />
        <SearchBox initial={q} />
        <div className="mt-4 card card-pad space-y-3">
          {isToken ? <TokenLabel mint={address} tokens={names} /> : <p className="text-sm">This address is not saved in the app yet.</p>}
          {isToken ? <p className="text-xs text-muted">The name comes from a third-party source and is not verified. Check the address.</p> : null}
          <div className="flex flex-wrap gap-2">
            <Link className="btn btn-primary" href={isToken ? "/tokens" : "/wallets"}>{isToken ? "Add it on the Tokens page" : "Add it on the Wallets page"}</Link>
            {isToken ? null : <Link className="btn" href="/tokens">It is a token: add on the Tokens page</Link>}
            <a className="btn" href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer">Open in explorer ↗</a>
          </div>
        </div>
        {events.length ? (
          <section className="mt-4 card card-pad">
            <h2 className="mb-2 text-sm font-semibold">Recent trades of this token by monitored wallets</h2>
            <ul className="space-y-1 text-sm">
              {events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-2">
                  <Badge tone={e.side === "buy" ? "good" : "warn"}>{e.side}</Badge>
                  <Link className="font-mono underline" href={`/wallets/${e.walletId}`}>{shortAddress(e.walletAddress, 5, 5)}</Link>
                  <span className="text-muted">{formatDateTime(e.blockTime)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </>
    );
  }

  const [wallets, tokens, named] = await Promise.all([
    safe(async () => (await (await getRepository()).listWallets({ q, status: "all", pageSize: 10 })).items, []),
    safe(async () => (await (await getTokenRepository()).listTokens({ q, status: "all", pageSize: 10 })).items, []),
    safe(async () => (await getTokenIdentityRepository()).search(q, 10), []),
  ]);
  const listed = new Set(tokens.map((t) => t.address));
  const others = named.filter((t) => !listed.has(t.mint));
  const names = new Map(others.map((t) => [t.mint, t]));
  return (
    <>
      <PageHeader title={`Results for “${q}”`} subtitle="Token names are not verified: several different tokens can share one name." />
      <SearchBox initial={q} />
      {wallets.length + tokens.length + others.length === 0 ? (
        <div className="mt-4"><EmptyState title="Nothing found">Names are only found for wallets and tokens the app has already seen. Pasting the full address always works.</EmptyState></div>
      ) : null}
      {tokens.length + others.length ? (
        <section className="mt-4 card card-pad">
          <h2 className="mb-2 text-sm font-semibold">Tokens</h2>
          <ul className="space-y-2">
            {tokens.map((t) => (
              <li key={t.id}><Link className="underline" href={`/tokens/${t.id}`}>{t.symbol ?? t.name ?? shortAddress(t.address)}</Link> <span className="font-mono text-xs text-muted">{shortAddress(t.address, 6, 6)}</span></li>
            ))}
            {others.map((t) => <li key={t.mint}><TokenLabel mint={t.mint} tokens={names} /></li>)}
          </ul>
        </section>
      ) : null}
      {wallets.length ? (
        <section className="mt-4 card card-pad">
          <h2 className="mb-2 text-sm font-semibold">Wallets</h2>
          <ul className="space-y-1">
            {wallets.map((w) => (
              <li key={w.id}><Link className="underline" href={`/wallets/${w.id}`}>{w.displayLabel ?? shortAddress(w.address, 6, 6)}</Link> <span className="font-mono text-xs text-muted">{shortAddress(w.address, 6, 6)}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
