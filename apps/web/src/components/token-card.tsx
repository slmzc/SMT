import Link from "next/link";
import { isLookAlike, shortAddress, type Chain, type TokenIdentity } from "@smia/shared";
import { ChainMark, ChainTag } from "./chain-tag";
import { TokenIcon } from "./token-icon";
import { CopyButton } from "./copy-button";
import { Badge } from "./ui";
import { T } from "@/components/t";

/** A token in a list: icon with its chain's mark, symbol, full name, chain and short address. Names are not verified. */
export function TokenCard({ chain, address, identity, href, showChain = true }: { chain: Chain; address: string; identity: TokenIdentity | undefined; href?: string; showChain?: boolean }) {
  const symbol = identity?.symbol ?? identity?.name ?? shortAddress(address, 5, 5);
  const name = identity?.name && identity.name !== symbol ? identity.name : null;
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5 text-left">
      <span className="relative shrink-0">
        <TokenIcon url={identity?.logoUrl} text={identity?.symbol ?? identity?.name ?? "?"} size={34} />
        {/* The corner mark stands in only where the chain is not written beside it. */}
        {showChain ? null : <span className="absolute -bottom-1 -right-1 rounded-full ring-2 ring-panel"><ChainMark chain={chain} /></span>}
      </span>
      <span className="min-w-0 leading-tight">
        <span className="flex items-center gap-1">
          <Link href={href ?? `/search?q=${encodeURIComponent(address)}`} className="max-w-[12rem] truncate text-sm font-semibold hover:text-accent hover:underline">{symbol}</Link>
          {identity && isLookAlike(identity) ? <Badge tone="bad" title="This token uses the name of SOL, USDC or USDT but is a different token"><T s={"look-alike"} /></Badge> : null}
        </span>
        {name ? <span className="block max-w-[14rem] truncate text-xs" title={name}>{name}</span> : null}
        <span className="flex items-center gap-1.5">
          {showChain ? <ChainTag chain={chain} /> : null}
          <span className="font-mono text-[11px] text-muted" title={address}>{shortAddress(address, 4, 4)}</span>
          <CopyButton value={address} label="Copy token address" />
        </span>
      </span>
    </span>
  );
}
