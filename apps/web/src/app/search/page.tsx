import { EVM_CHAINS } from "@smia/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { PreviewCard } from "@/components/address-preview";
import { EvmSearch } from "@/components/evm-panels";
import { QuickAdd } from "@/components/quick-add";
import { previewAddress } from "@/lib/address-preview";
import { redirect } from "next/navigation";
import { VERIFIED_COINS, exploreHref, explorerUrl, isValidAddress, normalizeAddress, parseDomain, saveWalletName, shortAddress, type ParsedDomain, type TokenIdentity } from "@smia/shared";
import { domainNotice, lookupDomain } from "@/lib/sns";
import { TokenLabel } from "@/components/token-label";
import { SearchBox } from "@/components/search-box";
import { VerifiedList } from "@/components/verified-list";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { getRepository, getTokenIdentityRepository, getTokenRepository, getWalletMonitorRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Search" };
export const dynamic = "force-dynamic";
// "Add token" resolves details and runs qualification inside the same request.
export const maxDuration = 60;

async function safe<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

/** `paul.sol` → who holds it, then that wallet. The name is recorded when the wallet is saved. */
async function DomainResult({ q, domain }: { q: string; domain: ParsedDomain }) {
  const found = await lookupDomain(domain);
  const notice = domainNotice(domain);
  if (!found.ok) {
    return (
      <>
        <PageHeader title={domain.input} />
        <SearchBox initial={q} />
        <div className="mt-2"><EmptyState title={<T s={"Name not found"} />}>{found.message} {notice}</EmptyState></div>
      </>
    );
  }
  const { address } = found;
  const wallet = await (await getRepository()).findWallet("solana", address);
  const preview = wallet ? null : await previewAddress(address, true);
  const names = preview?.kind === "wallet" ? await getTokenNames([...preview.holdings.map((h) => h.mint), ...preview.trades.map((t) => t.tokenMint)]) : new Map<string, TokenIdentity>();
  if (wallet) await safe(async () => saveWalletName(await getRepository(), address, found.domain), false);
  return (
    <>
      <PageHeader title={found.domain} subtitle={<span className="break-all font-mono">{address}</span>} />
      <SearchBox initial={q} />
      {notice ? <p className="mt-2 text-sm text-warn">{notice}</p> : null}
      <div className="mt-2 card card-pad space-y-4">
        {wallet ? (
          <>
            <p className="text-sm">This wallet is already saved{wallet.displayLabel ? ` as “${wallet.displayLabel}”` : ""}.</p>
            <Link className="btn btn-primary" href={`/wallets/${wallet.id}`}><T s={"Open the wallet"} /></Link>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-2">
              <QuickAdd chain="solana" address={q} expected={address} mode="wallet" label="Add this wallet" primary />
              <QuickAdd chain="solana" address={q} expected={address} mode="wallet-follow" label="Add and follow" />
              <a className="btn" href={explorerUrl("solana", address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer ↗"} /></a>
            </div>
            <PreviewCard preview={preview!} tokens={names} />
          </>
        )}
      </div>
    </>
  );
}

export default async function SearchPage({ searchParams }: { searchParams?: Promise<{ q?: string | string[] }> }) {
  const raw = (await searchParams)?.q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 100) ?? "";
  if (!q) {
    return (
      <>
        <PageHeader title={<T s={"Search"} />} subtitle={<T s={"Paste a wallet or token address, or type a token or wallet name."} />} />
        <SearchBox />
      </>
    );
  }

  const domain = parseDomain(q);
  if (domain) return <DomainResult q={q} domain={domain} />;

  const solana = isValidAddress("solana", q);
  const chain = solana ? "solana" : isValidAddress("ethereum", q) ? "ethereum" : null;

  if (chain) {
    const address = normalizeAddress(chain, q);
    const repo = await getRepository();
    for (const c of chain === "solana" ? (["solana"] as const) : EVM_CHAINS) {
      const w = await repo.findWallet(c, address);
      if (w) redirect(`/wallets/${w.id}`);
    }
    const tokens = await safe(async () => (await (await getTokenRepository()).listTokens({ q: address, status: "all", pageSize: 5 })).items, []);
    const token = tokens.find((t) => t.address === address);
    if (token) redirect(`/tokens/${token.id}`);

    if (!solana) {
      return (
        <>
          <PageHeader title="Address" subtitle={<span className="break-all font-mono">{address}</span>} />
          <SearchBox initial={q} />
          <div className="mt-2 space-y-3">
            <p className="text-sm text-muted"><T s={"Not saved in the app yet."} /></p>
            <Link className="btn btn-primary" href={exploreHref({ address })}><T s={"Explore without saving"} /></Link>
            <EvmSearch address={address} />
          </div>
        </>
      );
    }

    const preview = await previewAddress(address);
    const mints = preview.kind === "wallet" ? [...preview.holdings.map((h) => h.mint), ...preview.trades.map((t) => t.tokenMint)] : [];
    const names = await getTokenNames([address, ...mints]);
    const identity = names.get(address);
    const events = await safe(async () => (await (await getWalletMonitorRepository()).listEvents({ limit: 500 })).filter((e) => e.tokenMint === address).slice(0, 20), []);
    // A name from the token list also marks a token when no market or mint answer came back.
    const kind = preview.kind !== "unknown" ? preview.kind : identity?.symbol || identity?.name ? "token" : null;
    const title = kind === "token" ? `Token ${(preview.kind === "token" ? preview.symbol : null) ?? identity?.symbol ?? identity?.name ?? ""}` : kind === "wallet" ? "Wallet" : "Address";
    return (
      <>
        <PageHeader title={title} subtitle={<span className="break-all font-mono">{address}</span>} />
        <SearchBox initial={q} />
        <div className="mt-2 card card-pad space-y-4">
          <p className="text-sm text-muted"><T s={"Not saved in the app yet."} /></p>
          <div className="flex flex-wrap items-start gap-2">
            <Link className="btn btn-primary" href={exploreHref({ chain, address })}><T s={"Explore without saving"} /></Link>
            {kind !== "wallet" ? <QuickAdd chain={chain} address={address} mode="token-analyze" label="Add token and find winners" primary={kind === "token"} /> : null}
            {kind === "token" ? <QuickAdd chain={chain} address={address} mode="token" label="Add token only" /> : null}
            {kind !== "token" ? <QuickAdd chain={chain} address={address} mode="wallet" label="Add as wallet" primary={kind === "wallet"} /> : null}
            {kind !== "token" ? <QuickAdd chain={chain} address={address} mode="wallet-follow" label="Add wallet and follow" /> : null}
            <a className="btn" href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer ↗"} /></a>
          </div>
          {kind !== "wallet" ? <p className="text-xs text-muted"><T s={"“Find winners” reads the early buyers and can use about 100 provider calls from today’s budget."} /></p> : null}
          <PreviewCard preview={preview} tokens={names} />
          {kind ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">Not a {kind}?</summary>
              <div className="mt-2"><QuickAdd chain={chain} address={address} mode={kind === "token" ? "wallet" : "token"} label={kind === "token" ? "Add it as a wallet" : "Add it as a token"} /></div>
            </details>
          ) : null}
        </div>
        {events.length ? (
          <section className="mt-4 card card-pad">
            <h2 className="mb-2 text-sm font-semibold"><T s={"Recent trades of this token by monitored wallets"} /></h2>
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
    // EVM entries are cached as "<chain>:<address>"; the search shows the address.
    safe(async () => (await (await getTokenIdentityRepository()).search(q, 10)).map((x) => ({ ...x, mint: x.mint.slice(x.mint.indexOf(":") + 1) })), []),
  ]);
  const text = q.toLowerCase();
  const verified = text.length < 2 ? [] : VERIFIED_COINS.filter((c) => c.symbol.toLowerCase().includes(text) || c.name.toLowerCase().includes(text));
  const listed = new Set(tokens.map((t) => t.address));
  const others = named.filter((t) => !listed.has(t.mint));
  const names = new Map(others.map((t) => [t.mint, t]));
  return (
    <>
      <PageHeader title={`Results for “${q}”`} subtitle={<T s={"Token names are not verified: several different tokens can share one name."} />} />
      <SearchBox initial={q} />
      {wallets.length + tokens.length + others.length + verified.length === 0 ? (
        <div className="mt-4"><EmptyState title={<T s={"Nothing found"} />}><T s={"Names are only found for wallets and tokens the app has already seen. Pasting the full address always works."} /></EmptyState></div>
      ) : null}
      {verified.length ? (
        <section className="mt-4 card card-pad">
          <h2 className="mb-2 text-sm font-semibold"><T s={"Verified coins"} /></h2>
          <VerifiedList coins={verified} />
        </section>
      ) : null}
      {tokens.length + others.length ? (
        <section className="mt-4 card card-pad">
          <h2 className="mb-2 text-sm font-semibold"><T s={"Tokens"} /></h2>
          <ul className="space-y-2">
            {tokens.map((t) => (
              <li key={t.id}><Link className="underline" href={`/tokens/${t.id}`}>{t.symbol ?? t.name ?? shortAddress(t.address)}</Link> <span className="font-mono text-xs text-muted">{shortAddress(t.address, 6, 6)}</span></li>
            ))}
            {others.map((t) => (
              <li key={t.mint} className="flex flex-wrap items-center gap-3">
                <TokenLabel mint={t.mint} tokens={names} />
                <QuickAdd chain="solana" address={t.mint} mode="token-analyze" label="Add and find winners" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {wallets.length ? (
        <section className="mt-4 card card-pad">
          <h2 className="mb-2 text-sm font-semibold"><T s={"Wallets"} /></h2>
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
