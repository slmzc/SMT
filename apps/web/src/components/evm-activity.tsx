import Link from "next/link";
import { NATIVE_SYMBOL, explorerTxUrl, shortAddress, type EvmChain } from "@smia/shared";
import { monitoredEvmWallets } from "@/lib/evm-monitor";
import { formatAmount, formatDateTime } from "@/lib/format";
import { getRepository } from "@/lib/repository";
import { Badge } from "./ui";
import { T } from "./t";

/** Stored trades of monitored Ethereum / Base / BNB wallets. */
export async function EvmActivity() {
  const wallets = await monitoredEvmWallets().catch(() => []);
  if (!wallets.length) return null;
  const repo = await getRepository();
  const rows = (await Promise.all(wallets.map(async (w) => (await repo.listTrades(w.id, 30)).map((t) => ({ ...t, w }))))).flat()
    .sort((a, b) => b.blockTime.localeCompare(a.blockTime)).slice(0, 30);
  return (
    <section className="card card-pad mt-4 space-y-2" aria-labelledby="ea-h">
      <h2 id="ea-h" className="text-sm font-semibold"><T s={"Ethereum, Base and BNB wallets"} /> ({wallets.length})</h2>
      {rows.length ? <ul className="space-y-1 text-sm">{rows.map((t) => (
        <li key={`${t.w.id}${t.signature}${t.tokenMint}${t.side}`} className="flex flex-wrap items-center gap-2">
          <Badge tone={t.side === "buy" ? "good" : "warn"}>{t.side}</Badge><Badge>{t.w.chain}</Badge>
          <Link className="font-mono underline" href={`/wallets/${t.w.id}`}>{t.w.displayLabel ?? shortAddress(t.w.address, 5, 5)}</Link>
          <span className="font-mono text-xs">{shortAddress(t.tokenMint, 6, 6)}</span>
          <span className="tabular-nums">{formatAmount(t.quoteAmount)} {t.quoteKind === "NATIVE" ? NATIVE_SYMBOL[t.w.chain as EvmChain] : "USD"}</span>
          <span className="text-muted">{formatDateTime(t.blockTime)}</span>
          <a className="text-accent" href={explorerTxUrl(t.w.chain, t.signature)} target="_blank" rel="noopener noreferrer">↗</a>
        </li>
      ))}</ul> : <p className="text-sm text-muted"><T s={"No trades read yet. The scheduled run checks three wallets at a time."} /></p>}
    </section>
  );
}
