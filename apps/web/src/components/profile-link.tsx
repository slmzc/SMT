import Link from "next/link";
import { exploreHref, shortAddress, type Chain } from "@smia/shared";
import { T } from "./t";

/** Every address has a profile: Explore opens one for any wallet, token, pool or exchange, saved or not. */
export function ProfileLink({ chain, address }: { chain: Chain; address: string }) {
  return <a className="text-xs text-accent hover:underline" href={exploreHref({ chain, address })} title={address}><T s={"profile"} /> ↗</a>;
}

/** Inline clickable address that links to the search/profile page. Use anywhere an address is shown. */
export function AddressLink({ address, chain, pre = 5, post = 5, full = false, className }: { address: string; chain?: Chain; pre?: number; post?: number; full?: boolean; className?: string }) {
  const display = full ? address : shortAddress(address, pre, post);
  const href = chain ? exploreHref({ chain, address }) : `/search?q=${address}`;
  return <Link className={className ?? "font-mono text-accent hover:underline"} href={href} title={address}>{display}</Link>;
}
