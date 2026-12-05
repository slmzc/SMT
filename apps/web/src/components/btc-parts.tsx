import Link from "next/link";
import { toBtc, type BtcStoredTx, type BtcWallet } from "@smia/shared";
import { Badge } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

export const btc = (sats: number, digits = 3) => `${toBtc(sats).toLocaleString("en-US", { maximumFractionDigits: toBtc(Math.abs(sats)) >= 100 ? 1 : digits })} BTC`;
export const usdOf = (sats: number, price: number | null) => (price ? `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 }).format(toBtc(Math.abs(sats)) * price)}` : null);
export const shortAddr = (a: string) => (a.length > 16 ? `${a.slice(0, 7)}…${a.slice(-6)}` : a);

export function BtcTxRow({ tx, wallet, t, price }: { tx: BtcStoredTx; wallet?: BtcWallet; t: (s: string) => string; price: number | null }) {
  const usd = usdOf(tx.netSats, tx.btcUsd ?? price);
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line py-2 text-sm first:border-t-0">
      <Badge tone={tx.direction === "in" ? "good" : tx.direction === "out" ? "bad" : "neutral"}>{tx.direction === "in" ? t("INFLOW") : tx.direction === "out" ? t("OUTFLOW") : t("SELF")}</Badge>
      <span className="font-semibold tabular-nums">{btc(Math.abs(tx.netSats))}</span>
      {usd ? <span className="text-xs text-muted">~{usd}</span> : null}
      {wallet ? <Link className="font-medium hover:text-accent hover:underline" href={`/bitcoin/${wallet.address}`}>{wallet.label}</Link> : null}
      {wallet ? <Badge>{t(wallet.category)}</Badge> : null}
      {tx.counterparties[0] ? (
        <span className="text-xs text-muted">{tx.direction === "in" ? t("from") : t("to")} <span className="font-mono">{shortAddr(tx.counterparties[0].address)}</span>{tx.counterpartyCount > 1 ? ` +${tx.counterpartyCount - 1}` : ""}</span>
      ) : null}
      {!tx.confirmed ? <Badge tone="warn">{t("not confirmed yet")}</Badge> : null}
      {tx.batch ? <Badge title={t("Many inputs or outputs: this may be a batch payment or a consolidation, not one payment.")}>{t("batch payment")}</Badge> : null}
      <a className="font-mono text-xs text-muted hover:text-accent hover:underline" href={`https://mempool.space/tx/${tx.txid}`} target="_blank" rel="noopener noreferrer">{tx.txid.slice(0, 8)}…</a>
      <span className="ml-auto text-xs text-muted">{tx.blockTime ? formatDateTime(new Date(tx.blockTime * 1000).toISOString()) : formatDateTime(tx.firstSeenAt)}</span>
    </li>
  );
}
