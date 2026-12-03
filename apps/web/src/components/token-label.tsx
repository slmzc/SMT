import Link from "next/link";
import { isLookAlike, shortAddress, type TokenIdentity } from "@smia/shared";
import { Badge } from "./ui";
import { TokenIcon } from "./token-icon";
import { CopyButton } from "./copy-button";
import { T } from "@/components/t";

/** A token as people know it (logo, symbol, name), always with its address: names are not verified. */
export function TokenLabel({ mint, tokens, compact = false }: { mint: string; tokens: ReadonlyMap<string, TokenIdentity>; compact?: boolean }) {
  const t = tokens.get(mint);
  const title = t?.symbol ?? t?.name ?? shortAddress(mint, 5, 5);
  return (
    <span className="inline-flex max-w-full items-center gap-2 align-middle">
      <TokenIcon url={t?.logoUrl} text={t?.symbol ?? t?.name ?? "?"} />
      <span className="min-w-0 leading-tight">
        <span className="flex items-center gap-1">
          <Link href={`/search?q=${encodeURIComponent(mint)}`} className="font-medium hover:text-accent hover:underline" title={t?.name ? `${t.name} · ${mint}` : mint}>{title}</Link>
          {t && isLookAlike(t) ? <Badge tone="bad" title="This token uses the name of SOL, USDC or USDT but is a different token"><T s={"look-alike"} /></Badge> : null}
          <CopyButton value={mint} label="Copy token address" />
        </span>
        {compact || !t ? null : <span className="block max-w-[16rem] truncate text-[11px] text-muted">{t.name ?? ""} <span className="font-mono">{shortAddress(mint, 4, 4)}</span></span>}
      </span>
    </span>
  );
}
