import Link from "next/link";
import { CHAIN_NAMES, type TokenGroupWithMembers, type Chain } from "@smia/shared";
import { ChainMark } from "./chain-tag";
import { Badge } from "./ui";
import { T } from "@/components/t";
import { shortAddress } from "@smia/shared";

/**
 * Displays a token group: the same coin on multiple chains.
 * Shows each chain member with an icon, and a visual comparison.
 */
export function TokenGroupCard({ group, currentTokenId }: { group: TokenGroupWithMembers; currentTokenId: string }) {
  if (group.members.length < 2) return null;
  return (
    <section className="card card-pad space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold"><T s={"Cross-chain group"} /></h2>
        <Badge tone="accent">{group.symbol}</Badge>
        <span className="text-xs text-muted">{group.members.length} <T s={"networks"} /></span>
      </div>
      <p className="text-xs text-muted"><T s={"This token exists on multiple networks. The same coin is tracked as one unified group."} /></p>
      <ul className="divide-y divide-line">
        {group.members.map((m) => {
          const isCurrent = m.tokenId === currentTokenId;
          return (
            <li key={m.tokenId} className={`flex items-center gap-3 py-2 text-sm ${isCurrent ? "bg-raised/50 -mx-3 px-3 rounded" : ""}`}>
              <ChainMark chain={m.chain} size={20} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{CHAIN_NAMES[m.chain]}</span>
                  {isCurrent ? <Badge tone="info"><T s={"current"} /></Badge> : null}
                </div>
                <span className="font-mono text-xs text-muted">{shortAddress(m.address, 8, 6)}</span>
              </div>
              {!isCurrent ? (
                <Link href={`/tokens/${m.tokenId}`} className="btn btn-sm"><T s={"View"} /></Link>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
