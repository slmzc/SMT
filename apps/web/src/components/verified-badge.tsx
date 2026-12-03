import { verifiedFor, type CoinKind } from "@smia/shared";
import { Badge } from "./ui";
import { T } from "./t";

export const COIN_KIND_TEXT: Record<CoinKind, string> = { native: "issuer’s own", wrapped: "wrapped coin", bridged: "bridged", pegged: "pegged by a third party" };

/** "✓ verified" for a known coin contract. Says which coin it is, never that it is safe. */
export function VerifiedBadge({ address, chain, compact = false }: { address: string; chain?: string; compact?: boolean }) {
  const coin = verifiedFor(address, chain);
  if (!coin) return null;
  return (
    <Badge tone={coin.kind === "native" || coin.kind === "wrapped" ? "good" : "info"} title={`${coin.name} · ${coin.issuer}. The contract address was checked against a published page. This is not a safety rating.`}>
      ✓{compact ? null : <> <T s={"verified"} />{coin.kind === "bridged" || coin.kind === "pegged" ? <> · <T s={COIN_KIND_TEXT[coin.kind]} /></> : null}</>}
    </Badge>
  );
}
