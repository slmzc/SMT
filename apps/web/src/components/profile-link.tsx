import { exploreHref, type Chain } from "@smia/shared";
import { T } from "./t";

/** Every address has a profile: Explore opens one for any wallet, token, pool or exchange, saved or not. */
export function ProfileLink({ chain, address }: { chain: Chain; address: string }) {
  return <a className="text-xs text-accent hover:underline" href={exploreHref({ chain, address })} title={address}><T s={"profile"} /> ↗</a>;
}
