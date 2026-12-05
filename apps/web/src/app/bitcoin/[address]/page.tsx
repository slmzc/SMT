import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { btcAddressType, normalizeBtcAddress } from "@smia/shared";
import { BtcTxRow, btc, usdOf } from "@/components/btc-parts";
import { CopyButton } from "@/components/copy-button";
import { T } from "@/components/t";
import { Badge, PageHeader } from "@/components/ui";
import { btcPrice } from "@/lib/bitcoin";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { getBtcRepository, getConfig } from "@/lib/repository";

export const metadata: Metadata = { title: "Bitcoin wallet" };
export const dynamic = "force-dynamic";

export default async function BtcWalletPage({ params }: { params: Promise<{ address: string }> }) {
  const address = normalizeBtcAddress(decodeURIComponent((await params).address));
  if (!btcAddressType(address)) notFound();
  const t = await getT();
  const repo = getBtcRepository();
  const wallet = (await repo.listWallets()).find((w) => w.address === address);
  if (!wallet) notFound();
  const [txs, balances, all] = await Promise.all([repo.listTxs({ address, limit: 200 }), repo.listBalances(address, 60), repo.listWallets()]);
  const names = new Map(all.map((w) => [w.address, w.label]));
  const price = getConfig().mode === "live" ? await btcPrice() : 95_000;
  const inTotal = txs.reduce((n, x) => n + x.inSats, 0), outTotal = txs.reduce((n, x) => n + x.outSats, 0);
  return (
    <div className="space-y-6">
      <PageHeader title={wallet.label} subtitle={<span className="inline-flex flex-wrap items-center gap-2 font-mono text-xs">{address}<CopyButton value={address} /></span>} actions={<Link className="btn" href="/bitcoin">{t("Back to Bitcoin wallets")}</Link>} />
      <section className="card card-pad space-y-1 text-sm">
        <p><Badge>{t(wallet.category)}</Badge> {t("Balance")} <b>{wallet.balanceSats === null ? "—" : btc(wallet.balanceSats)}</b>{wallet.balanceSats !== null && usdOf(wallet.balanceSats, price) ? ` (~${usdOf(wallet.balanceSats, price)})` : ""}</p>
        <p className="text-xs text-muted">{t("Stored transactions")}: {txs.length} · {t("in")} {btc(inTotal)} · {t("out")} {btc(outTotal)} · {t("checked")} {wallet.lastCheckedAt ? formatDateTime(wallet.lastCheckedAt) : "—"}</p>
      </section>
      <section className="card card-pad space-y-2" aria-labelledby="t-h">
        <h2 id="t-h" className="font-semibold"><T s={"Transactions"} /></h2>
        {txs.length ? <ul>{txs.map((x) => <BtcTxRow key={x.txid} tx={x} t={t} price={price} names={names} />)}</ul> : <p className="text-sm text-muted"><T s={"No transactions stored yet."} /></p>}
      </section>
      <section className="card card-pad space-y-2" aria-labelledby="b-h">
        <h2 id="b-h" className="font-semibold"><T s={"Balance over time"} /></h2>
        {balances.length ? <ul className="text-sm">{balances.map((b) => (
          <li key={b.observedAt} className="flex flex-wrap gap-x-3 border-t border-line py-1 tabular-nums first:border-t-0"><span className="text-xs text-muted">{formatDateTime(b.observedAt)}</span><span>{btc(b.balanceSats)}</span></li>))}</ul> : <p className="text-sm text-muted"><T s={"A point is stored whenever the balance changes."} /></p>}
      </section>
    </div>
  );
}
