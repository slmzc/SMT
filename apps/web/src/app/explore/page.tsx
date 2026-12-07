import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  CHAIN_NAMES, EVM_CHAINS, exploreHref, explorerUrl, isEvmChain, isValidAddress, normalizeAddress, parseDomain, parseTrail, shortAddress, trailWith, verifiedCoin,
  type Chain, type ExploreRef,
} from "@smia/shared";
import { ChainMark, ChainTag } from "@/components/chain-tag";
import { CopyButton } from "@/components/copy-button";
import { ExploreHistory, RememberVisit } from "@/components/explore-history";
import { ExploreToken } from "@/components/explore-token";
import { ExploreWallet } from "@/components/explore-wallet";
import { namesFor } from "@/components/explore-links";
import type { Here } from "@/components/explore-parts";
import { Identicon } from "@/components/identicon";
import { QuickAdd } from "@/components/quick-add";
import { TokenIcon } from "@/components/token-icon";
import { Badge, PageHeader } from "@/components/ui";
import { VerifiedBadge } from "@/components/verified-badge";
import { T } from "@/components/t";
import { savedNames } from "@/lib/holder-names";
import { previewAddress } from "@/lib/address-preview";
import { evmKind, evmPresence, firstUsed, type ChainPresence } from "@/lib/explore";
import { getT } from "@/lib/lang-server";
import { getRepository, getTokenRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { lookupDomain } from "@/lib/sns";

export const metadata: Metadata = { title: "Explore" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Moves between explore pages are plain links (full page loads): client-side navigation between them sometimes did not apply.
type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").trim();

async function safe<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

function Form({ initial }: { initial: string }) {
  return (
    <form action="/explore" className="flex gap-2">
      <input key={initial} name="q" defaultValue={initial} required maxLength={100} className="input min-w-0 flex-1" aria-label="Address" placeholder="Address · name.sol" />
      <button type="submit" className="btn btn-primary"><T s={"Explore"} /></button>
    </form>
  );
}

function Start({ message }: { message?: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <PageHeader title={<T s={"Explore"} />} subtitle={<T s={"Open any wallet or token without saving it, and follow its links from one address to the next."} />} />
      <Form initial="" />
      {message}
      <ExploreHistory />
    </div>
  );
}

/** The path walked so far. Each stop is a link back to it. */
function Trail({ stops }: { stops: ExploreRef[] }) {
  if (stops.length < 2) return null;
  return (
    <nav aria-label="Path" className="flex flex-wrap items-center gap-1 text-xs">
      {stops.map((s, i) => {
        const label = verifiedCoin(s.chain, s.address)?.symbol ?? shortAddress(s.address, 4, 4);
        return (
          <span key={`${s.chain}:${s.address}`} className="flex items-center gap-1">
            {i ? <span aria-hidden className="text-muted">→</span> : null}
            {i === stops.length - 1
              ? <span aria-current="page" className="rounded-md bg-accent/15 px-2 py-1 font-mono font-semibold text-accent">{label}</span>
              : <a className="rounded-md border border-line px-2 py-1 font-mono hover:bg-raised" href={exploreHref(s, stops.slice(0, i))} title={`${CHAIN_NAMES[s.chain]} · ${s.address}`}>{label}</a>}
          </span>
        );
      })}
    </nav>
  );
}

export default async function ExplorePage({ searchParams }: { searchParams?: Promise<Params> }) {
  const params = (await searchParams) ?? {};
  const q = one(params.q).slice(0, 100);
  if (!q) return <Start />;

  const domain = parseDomain(q);
  if (domain) {
    const found = await lookupDomain(domain);
    if (found.ok) redirect(exploreHref({ chain: "solana", address: found.address }, parseTrail(one(params.trail))));
    return <Start message={<p className="text-sm text-warn">{found.message}</p>} />;
  }
  const solana = isValidAddress("solana", q);
  if (!solana && !isValidAddress("ethereum", q)) return <Start message={<p className="text-sm text-warn"><T s={"That is not a wallet or token address."} /></p>} />;

  const address = normalizeAddress(solana ? "solana" : "ethereum", q);
  const cfg = await getRuntimeConfig();
  const asked = one(params.chain);
  const evmAsked = EVM_CHAINS.find((c) => c === asked);
  // A 0x address has the same form on every EVM chain: without one in the link, look where it is actually used.
  const presence: ChainPresence[] = solana ? [] : await evmPresence(address);
  const chain: Chain = solana ? "solana" : evmAsked ?? firstUsed(presence);
  const trail = parseTrail(one(params.trail));
  const here: Here = { chain, address, trail, next: trailWith(trail, { chain, address }) };
  const flags = Object.fromEntries(["links", "trades", "buyers", "risk", "holders", "cross", "live"].map((k) => [k, one(params[k])]));

  let kind: "token" | "wallet" | "contract";
  // Links from a pool list say it is a token, which also covers a brand new one the other look-ups miss.
  if (one(params.as) === "token") kind = "token";
  else if (isEvmChain(chain)) kind = await evmKind(chain, address, presence.find((p) => p.chain === chain));
  else kind = verifiedCoin("solana", address) || (await previewAddress(address)).kind === "token" ? "token" : "wallet";

  const repo = await getRepository();
  const wallet = await safe(() => repo.findWallet(chain, address), null);
  const token = (await safe(async () => (await (await getTokenRepository()).listTokens({ q: address, status: "all", pageSize: 5 })).items, [])).find((t) => t.address === address && t.chain === chain);
  const t = await getT();
  const given = kind === "token" ? undefined : (await savedNames(chain, [address])).get(address);
  const identity = kind === "token" ? (await namesFor(chain, [address])).get(address) : undefined;

  return (
    <div className="min-w-0 space-y-4 [&>*]:min-w-0">
      <Form initial={address} />
      <RememberVisit chain={chain} address={address} kind={kind} label={identity?.symbol ?? wallet?.displayLabel ?? null} />
      <Trail stops={here.next} />
      <header className="card card-pad space-y-3">
        <div className="flex flex-wrap items-start gap-3">
          {kind === "token" ? <TokenIcon url={identity?.logoUrl} text={identity?.symbol ?? "?"} size={48} /> : <Identicon value={address} size={48} />}
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="truncate text-xl font-semibold tracking-tight">{identity?.symbol ?? wallet?.displayLabel ?? given?.label ?? shortAddress(address, 6, 6)}{identity?.name && identity.name !== identity.symbol ? <span className="ml-2 text-sm font-normal text-muted">{identity.name}</span> : null}</h1>
            <p className="break-all font-mono text-xs text-muted">{address} <CopyButton value={address} label="Copy address" /></p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone="info"><T s={kind} /></Badge>
              {given ? <Badge tone="warn" title={`${given.source}${given.sourceId ? ` · ${given.sourceId}` : ""}`}>{given.category}</Badge> : null}
              <ChainTag chain={chain} />
              <VerifiedBadge chain={chain} address={address} />
              {wallet || token ? <Badge tone="accent"><T s={"saved"} /></Badge> : <Badge><T s={"not saved"} /></Badge>}
              {cfg.mode === "demo" ? <Badge tone="bad"><T s={"synthetic"} /></Badge> : null}
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            {token ? <a className="btn" href={`/tokens/${token.id}`}><T s={"Open the saved token"} /></a>
              : wallet ? <a className="btn" href={`/entity/${address}?chain=${chain}`}><T s={"Full profile"} /></a>
              : <QuickAdd chain={chain} address={address} mode={kind === "token" ? "token" : "wallet"} label={t("Save")} primary />}
            <a className="btn" href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer ↗"} /></a>
          </div>
        </div>
        {solana ? null : (
          <nav aria-label="Chain" className="flex flex-wrap gap-2">
            {EVM_CHAINS.map((c) => {
              const p = presence.find((x) => x.chain === c);
              return (
                <a key={c} className={`btn ${c === chain ? "btn-primary" : ""}`} href={exploreHref({ chain: c, address }, trail)}>
                  <span className="inline-flex items-center gap-1"><ChainMark chain={c} />{CHAIN_NAMES[c]}</span>{p?.answered ? <span className="ml-1 text-[11px] opacity-75">{p.contract ? "◆" : p.sent || p.coin ? "●" : "○"}</span> : null}
                </a>
              );
            })}
          </nav>
        )}
        {!solana && presence.some((p) => p.answered) ? <p className="text-[11px] text-muted"><T s={"● used · ◆ contract · ○ nothing sent and no coin on that chain"} /></p> : null}
        {kind === "contract" ? <p className="text-sm text-warn"><T s={"This is a contract (for example a pool, router or smart wallet), not one person’s account."} /></p> : null}
      </header>

      {kind === "token" ? <ExploreToken here={here} flags={flags} /> : <ExploreWallet here={here} flags={flags} />}
    </div>
  );
}
