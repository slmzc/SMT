import { exploreHref, type Chain, type ExploreRef } from "@smia/shared";
import type { Stored } from "@/lib/evm-snapshot";
import { formatDateTime } from "@/lib/format";
import { T } from "./t";

export interface Here {
  chain: Chain;
  address: string;
  /** The path that led here. */
  trail: ExploreRef[];
  /** The path including this stop: carried by every link going further. */
  next: ExploreRef[];
}

/** When a read answer was taken, and the way to take it again. */
export function ReadBar({ stored, here, flag }: { stored: Stored<unknown>; here: Here; flag: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
      <span><T s={stored.saved ? "Saved result, read" : "Read"} /> {formatDateTime(stored.observedAt)}</span>
      <a className="underline" data-live href={exploreHref(here, here.trail, { ...(flag === "buyers" ? { as: "token" } : {}), [flag]: "again" })}><T s={"Search again"} /></a>
    </p>
  );
}
