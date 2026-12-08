import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { btcAddressType, normalizeBtcAddress, toBtc } from "@smia/shared";
import { BtcTxRow, btc, usdOf } from "@/components/btc-parts";
import { CopyButton } from "@/components/copy-button";
import { T } from "@/components/t";
import { Badge, PageHeader, Stat } from "@/components/ui";
import { btcPrice } from "@/lib/bitcoin";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { getBtcRepository, getConfig } from "@/lib/repository";
import { Identicon } from "@/components/identicon";

export const metadata: Metadata = { title: "Bitcoin wallet" };
export const dynamic = "force-dynamic";

export default async function BtcWalletPage({ params }: { params: Promise<{ address: string }> }) {
  const address = normalizeBtcAddress(decodeURIComponent((await params).address));
  if (!btcAddressType(address)) notFound();
  const t = await getT();
  const repo = getBtcRepository();
  const wallets = await repo.listWallets();
  const wallet = wallets.find((w) => w.address === address);
  if (!wallet) notFound();

  const [txs, balances] = await Promise.all([
    repo.listTxs({ address, limit: 200 }),
    repo.listBalances(address, 60),
  ]);
  const names = new Map(wallets.map((w) => [w.address, w.label]));
  const price = getConfig().mode === "live" ? await btcPrice() : 95_000;

  // Stats
  const inTotal = txs.reduce((n, x) => n + x.inSats, 0);
  const outTotal = txs.reduce((n, x) => n + x.outSats, 0);
  const netTotal = inTotal - outTotal;
  const inflowTxs = txs.filter((x) => x.direction === "in");
  const outflowTxs = txs.filter((x) => x.direction === "out");
  const biggestIn = inflowTxs.length ? Math.max(...inflowTxs.map((x) => x.inSats)) : 0;
  const biggestOut = outflowTxs.length ? Math.max(...outflowTxs.map((x) => x.outSats)) : 0;
  const addrType = btcAddressType(address);

  // Related wallets in same entity
  const sameEntity = wallets.filter((w) => w.label === wallet.label && w.address !== address);

  return (
    <div className="space-y-5">
      {/* Header with chain badge */}
      <header className="card card-pad space-y-3">
        <div className="flex flex-wrap items-start gap-3">
          <Identicon value={address} />
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{wallet.label}</h1>
            <p className="break-all font-mono text-xs text-muted">{address} <CopyButton value={address} label={t("Copy address")} /></p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone="accent"><span className="inline-flex items-center gap-1">₿ Bitcoin</span></Badge>
              <Badge>{t(wallet.category)}</Badge>
              {addrType ? <Badge tone="neutral">{addrType}</Badge> : null}
              {wallet.balanceSats !== null && wallet.balanceSats > 0 ? (
                <Badge tone="good">{btc(wallet.balanceSats)}</Badge>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Link className="btn" href="/bitcoin"><T s={"Back to Bitcoin wallets"} /></Link>
            <a className="btn" href={`https://mempool.space/address/${address}`} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer"} /> ↗</a>
          </div>
        </div>
      </header>

      {/* Related wallets under same entity */}
      {sameEntity.length > 0 ? (
        <section className="card card-pad space-y-2" aria-labelledby="rel-h">
          <h2 id="rel-h" className="text-sm font-semibold">
            <T s={"Other wallets under this entity"} /> <Badge tone="accent">{sameEntity.length}</Badge>
          </h2>
          <ul className="divide-y divide-line/40">
            {sameEntity.map((w) => (
              <li key={w.address} className="flex items-center gap-3 py-2 text-sm">
                <span className="text-xs">₿</span>
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-xs text-muted">{w.address.slice(0, 10)}…{w.address.slice(-8)}</span>
                  <span className="ml-2 text-xs text-muted">({t(w.category)})</span>
                </div>
                <span className="tabular-nums text-xs">{w.balanceSats !== null ? btc(w.balanceSats) : "—"}</span>
                <Link href={`/bitcoin/${w.address}`} className="btn btn-sm"><T s={"View"} /></Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Stats */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={<T s={"Balance"} />} value={wallet.balanceSats !== null ? btc(wallet.balanceSats) : "—"} hint={wallet.balanceSats !== null && price ? usdOf(wallet.balanceSats, price) : undefined} />
        <Stat label={<T s={"Total In"} />} value={btc(inTotal)} hint={`${inflowTxs.length} ${t("transactions")}`} />
        <Stat label={<T s={"Total Out"} />} value={btc(outTotal)} hint={`${outflowTxs.length} ${t("transactions")}`} />
        <Stat label={<T s={"Net Flow"} />} value={<span className={netTotal >= 0 ? "text-good" : "text-bad"}>{netTotal >= 0 ? "+" : ""}{btc(netTotal)}</span>} />
        <Stat label={<T s={"Biggest Inflow"} />} value={biggestIn > 0 ? btc(biggestIn) : "—"} />
        <Stat label={<T s={"Last Checked"} />} value={wallet.lastCheckedAt ? formatDateTime(wallet.lastCheckedAt) : "—"} />
      </section>

      {/* Transactions */}
      <section className="card card-pad space-y-2" aria-labelledby="t-h">
        <div className="flex items-center justify-between">
          <h2 id="t-h" className="font-semibold"><T s={"Transactions"} /> <Badge tone="neutral">{txs.length}</Badge></h2>
        </div>
        {txs.length ? (
          <div className="max-h-[32rem] overflow-auto">
            <ul>{txs.map((x) => <BtcTxRow key={x.txid} tx={x} t={t} price={price} names={names} />)}</ul>
          </div>
        ) : (
          <p className="text-sm text-muted"><T s={"No transactions stored yet."} /></p>
        )}
      </section>

      {/* Balance over time */}
      <section className="card card-pad space-y-2" aria-labelledby="b-h">
        <h2 id="b-h" className="font-semibold"><T s={"Balance over time"} /></h2>
        {balances.length ? (
          <>
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-panel text-left text-muted">
                  <tr>
                    <th className="th"><T s={"Time"} /></th>
                    <th className="th text-right"><T s={"Balance"} /></th>
                    <th className="th text-right"><T s={"Value"} /></th>
                  </tr>
                </thead>
                <tbody>
                  {balances.map((b) => (
                    <tr key={b.observedAt} className="border-t border-line">
                      <td className="td text-xs text-muted">{formatDateTime(b.observedAt)}</td>
                      <td className="td tabular-nums text-right">{btc(b.balanceSats)}</td>
                      <td className="td tabular-nums text-right text-muted">{usdOf(b.balanceSats, price) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted"><T s={"A point is stored whenever the balance changes."} /></p>
          </>
        ) : (
          <p className="text-sm text-muted"><T s={"A point is stored whenever the balance changes."} /></p>
        )}
      </section>

      <p className="text-xs text-muted"><T s={"Public Bitcoin data. Who owns an address is only what you wrote."} /></p>
    </div>
  );
}
