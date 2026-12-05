import Link from "next/link";
import { perpEventText, type PerpEvent, type PerpTrader } from "@smia/shared";
import { Badge } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: Math.abs(n) >= 1000 ? "compact" : "standard", maximumSignificantDigits: 3 }).format(n)}`);
export const nameOf = (t: Pick<PerpTrader, "address" | "label">) => t.label ?? `${t.address.slice(0, 6)}…${t.address.slice(-4)}`;
const KIND_TONE = { opened: "good", closed: "neutral", increased: "good", reduced: "warn", flipped: "warn", leverage: "info" } as const;

export function EventRow({ e, name, t }: { e: PerpEvent; name: string; t: (s: string) => string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line py-2 text-sm first:border-t-0">
      <Badge tone={KIND_TONE[e.kind]}>{t(e.kind.toUpperCase())}</Badge>
      <Link className="font-medium hover:text-accent hover:underline" href={`/perps/${e.address}`}>{name}</Link>
      <span className="font-mono text-xs">{perpEventText(e)}</span>
      {e.leverageAfter !== null ? <span className="text-xs text-muted">{e.leverageAfter}×</span> : null}
      {e.kind === "closed" && e.lastUnrealizedPnl !== null ? <span className="text-xs text-muted">{t("last unrealized")} {usd(e.lastUnrealizedPnl)}</span> : null}
      {e.nearLiquidation ? <Badge tone="warn" title={t("The position was close to its liquidation price at the last reading, so it may have been liquidated rather than closed.")}>{t("near liquidation")}</Badge> : null}
      <span className="ml-auto text-xs text-muted">{formatDateTime(e.observedAt)}</span>
    </li>
  );
}

