import { CHAINS, CHAIN_NAMES, VERIFIED_CHECKED_AT, shortAddress, type VerifiedCoin } from "@smia/shared";
import Link from "next/link";
import { ChainTag } from "./chain-tag";
import { CopyButton } from "./copy-button";
import { VerifiedBadge } from "./verified-badge";
import { T } from "./t";

const link = (c: VerifiedCoin) => `/search?q=${c.address}`;

/** The app's checked coin contracts, grouped by chain, each with the page it was checked against. */
export function VerifiedList({ coins, href = link }: { coins: readonly VerifiedCoin[]; href?: (c: VerifiedCoin) => string }) {
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
        {CHAINS.filter((chain) => coins.some((c) => c.chain === chain)).map((chain) => (
          <div key={chain} className="space-y-1">
            <h3 className="flex items-center gap-1.5 font-semibold"><ChainTag chain={chain} /><span className="sr-only">{CHAIN_NAMES[chain]}</span></h3>
            <ul className="divide-y divide-line">
              {coins.filter((c) => c.chain === chain).map((c) => (
                <li key={c.address} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1">
                  <a className="font-semibold hover:text-accent hover:underline" href={href(c)}>{c.symbol}</a>
                  <VerifiedBadge chain={c.chain} address={c.address} />
                  <Link className="font-mono text-[11px] text-muted hover:text-accent hover:underline" href={`/search?q=${c.address}`} title={c.address}>{shortAddress(c.address, 4, 4)}</Link>
                  <CopyButton value={c.address} label="Copy token address" />
                  <a className="text-[11px] text-muted underline" href={c.source} target="_blank" rel="noopener noreferrer">{c.issuer} ↗</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted"><T s={"Checked against published pages on"} /> {VERIFIED_CHECKED_AT}. <T s={"Verified means the address is the coin it names. It is not a safety rating."} /></p>
    </div>
  );
}
