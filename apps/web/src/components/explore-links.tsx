import {
  EVM_NATIVE, SOL_MINT, exploreHref, nativeSymbol, shortAddress, verifiedCoin,
  type Chain, type ExploreRef, type LinkedAddress, type TokenIdentity,
} from "@smia/shared";
import { describeAddresses, loadLinks } from "@/lib/explore";
import { formatAmount, formatDateTime } from "@/lib/format";
import { getTokenNames, getEvmTokenNames } from "@/lib/token-names";
import { CopyButton } from "./copy-button";
import { Identicon } from "./identicon";
import { Badge } from "./ui";
import { ReadBar, type Here } from "./explore-parts";
import { TokenLabel } from "./token-label";
import { T } from "./t";

export async function namesFor(chain: Chain, mints: readonly string[]): Promise<Map<string, TokenIdentity>> {
  return chain === "solana" ? getTokenNames(mints) : getEvmTokenNames(chain, mints);
}

function Party({ p, chain, trail, info, contract, names }: {
  p: LinkedAddress; chain: Chain; trail: readonly ExploreRef[]; contract: boolean; names: ReadonlyMap<string, TokenIdentity>;
  info: Awaited<ReturnType<typeof describeAddresses>> extends Map<string, infer V> ? V | undefined : never;
}) {
  const coin = nativeSymbol(chain);
  const label = info?.saved?.displayLabel ?? info?.entity?.label;
  return (
    <li className="flex gap-2 py-2">
      <span className="shrink-0"><Identicon value={p.address} size={28} /></span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-1.5">
          <a className="truncate font-mono text-sm font-semibold hover:text-accent hover:underline" href={exploreHref({ chain, address: p.address }, trail)}>{label ?? shortAddress(p.address, 6, 6)}</a>
          <CopyButton value={p.address} label="Copy address" />
          {info?.saved ? <Badge tone="accent"><T s={"saved"} /></Badge> : null}
          {info?.entity ? <Badge tone="warn">{info.entity.kind}</Badge> : contract ? <Badge><T s={"contract"} /></Badge> : null}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          {p.coinIn > 0 ? <span className="text-good">↓ <T s={"received"} /> {formatAmount(p.coinIn)} {coin}</span> : null}
          {p.coinOut > 0 ? <span className="text-warn">↑ <T s={"sent"} /> {formatAmount(p.coinOut)} {coin}</span> : null}
          {p.coins.map((c) => {
            const symbol = verifiedCoin(chain, c.mint)?.symbol ?? shortAddress(c.mint, 4, 4);
            return <span key={c.mint}>{c.in > 0 ? <span className="text-good">↓ {formatAmount(c.in, 2)} </span> : null}{c.out > 0 ? <span className="text-warn">↑ {formatAmount(c.out, 2)} </span> : null}<a className="underline" href={exploreHref({ chain, address: c.mint }, trail)}>{symbol}</a></span>;
          })}
          {p.tokens.map((m) => <TokenLabel key={m} chain={chain} mint={m} tokens={names} compact href={exploreHref({ chain, address: m }, trail)} />)}
        </p>
        <p className="text-[11px] text-muted">{p.transactions} <T s={"transactions"} />{p.lastAt ? ` · ${formatDateTime(p.lastAt)}` : ""}</p>
      </div>
    </li>
  );
}

/** Who this wallet sent to or received from. Every row opens that address; the path back is kept. */
export async function ExploreLinks({ here, show, again }: { here: Here; show: boolean; again: boolean }) {
  const { chain, address, trail, next } = here;
  const stored = await loadLinks(chain, address, { read: show, again });
  const data = stored?.data;
  const money = data?.parties.filter((p) => !p.dust && (p.coinIn || p.coinOut || p.coins.length)) ?? [];
  const weak = data?.parties.filter((p) => !money.includes(p)) ?? [];
  const info = await describeAddresses(chain, data?.parties.map((p) => p.address) ?? []);
  const names = await namesFor(chain, weak.flatMap((p) => p.tokens).filter((m) => m !== SOL_MINT && m !== EVM_NATIVE));
  const row = (p: LinkedAddress) => <Party key={p.address} p={p} chain={chain} trail={next} info={info.get(p.address)} contract={data!.contracts.includes(p.address)} names={names} />;
  return (
    <section className="card card-pad space-y-2" aria-labelledby="xl-h">
      <h2 id="xl-h" className="font-semibold"><T s={"Connected addresses"} /></h2>
      {!data ? (
        <>
          {show || again ? <p className="text-sm text-warn"><T s={"Not available: it needs live mode, the chain’s data key and remaining daily budget."} /></p> : null}
          <a className="btn btn-primary" href={exploreHref({ chain, address }, trail, { links: "1" })}><T s={"Show connections"} /></a>
          <p className="text-xs text-muted">{chain === "solana" ? <T s={"Reads one page of recent transfers: 1 provider call."} /> : <T s={"Reads recent transfers in both directions: about 4 provider calls."} />}</p>
        </>
      ) : (
        <>
          {money.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-auto">{money.map(row)}</ul>
            : <p className="text-sm text-muted"><T s={"No coin or verified-coin transfers were found in what was read."} /></p>}
          {weak.length ? (
            <details>
              <summary className="cursor-pointer text-sm text-muted"><T s={"Weak links: only unverified tokens or tiny amounts"} /> ({weak.length})</summary>
              <p className="text-xs text-warn"><T s={"Anyone can send an unwanted token or a tiny amount to any address. These do not show a relationship."} /></p>
              <ul className="max-h-80 divide-y divide-line overflow-auto">{weak.map(row)}</ul>
            </details>
          ) : null}
          <p className="text-xs text-muted">
            <T s={"Observed transfers only. A transfer does not show that two addresses have one owner."} />{" "}
            {data.truncated ? <T s={"Older transfers were not read."} /> : null}
          </p>
          <ReadBar stored={stored!} here={here} flag="links" />
        </>
      )}
    </section>
  );
}
