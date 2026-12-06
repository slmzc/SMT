import Link from "next/link";
import { SATS_PER_BTC, summarizeFlows, type BtcStoredTx, type BtcWallet, type PerpEvent, type PerpTrader } from "@smia/shared";
import { BtcTxRow, btc } from "@/components/btc-parts";
import { EventRow, nameOf } from "@/components/perp-parts";
import { T } from "@/components/t";
import { Badge } from "@/components/ui";
import { seedDemoBitcoin } from "@/lib/bitcoin";
import { getT } from "@/lib/lang-server";
import { seedDemoPerps } from "@/lib/perps";
import { getBtcRepository, getConfig, getPerpRepository } from "@/lib/repository";

/** What the followed whales did lately, on the front page: the newest position changes and Bitcoin movements, three each. Reads stored data only. */
export async function PulsePanel() {
  const t = await getT();
  const demo = getConfig().mode !== "live";
  let traders: PerpTrader[] = [], events: PerpEvent[] = [], wallets: BtcWallet[] = [], txs: BtcStoredTx[] = [], failed = false;
  try {
    const perps = getPerpRepository(), bt = getBtcRepository();
    if (demo) await Promise.all([seedDemoPerps(perps), seedDemoBitcoin(bt)]);
    [traders, events, wallets, txs] = await Promise.all([perps.listTraders(), perps.listEvents({ limit: 60 }), bt.listWallets(), bt.listTxs({ sinceIso: new Date(Date.now() - 30 * 86_400_000).toISOString(), limit: 3000 })]);
  } catch {
    failed = true;
  }
  if (failed || (!traders.length && !wallets.length)) return null;
  const names = new Map(traders.map((x) => [x.address, x]));
  const wallet = new Map(wallets.map((w) => [w.address, w]));
  const labels = new Map(wallets.map((w) => [w.address, w.label]));
  const day = events.filter((e) => Date.now() - Date.parse(e.observedAt) < 86_400_000);
  const flows = summarizeFlows(txs.filter((x) => wallet.has(x.address)).map((x) => ({ category: wallet.get(x.address)!.category, address: x.address, netSats: x.netSats, inSats: x.inSats, outSats: x.outSats, seenAt: x.firstSeenAt })), new Date())["24h"].all;
  const big = txs.filter((x) => Math.abs(x.netSats) >= 1 * SATS_PER_BTC).slice(0, 3);
  return (
    <section className="stagger mb-5 grid gap-4 lg:grid-cols-2" aria-label={t("What the followed whales did lately")}>
      <div className="card card-pad group relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-accent/[0.03] to-transparent" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold"><T s={"Top position holders: latest changes"} /></h2>
            <Link className="text-xs text-accent hover:underline transition-colors" href="/perps">{t("Open")} →</Link>
          </div>
          <p className="text-xs text-muted">{traders.filter((x) => x.active).length} {t("traders followed")} · {day.length} {t("changes in 24 hours")}</p>
          {events.length ? <ul className="mt-1">{events.slice(0, 3).map((e) => <EventRow key={e.id} e={e} name={names.get(e.address) ? nameOf(names.get(e.address)!) : e.address} t={t} />)}</ul> : <p className="mt-2 text-sm text-muted"><T s={"Nothing changed yet. The first reading of a trader is only a starting point."} /></p>}
        </div>
      </div>
      <div className="card card-pad group relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-accent2/[0.03] to-transparent" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold"><T s={"Bitcoin wallets: latest movements"} /></h2>
            <Link className="text-xs text-accent hover:underline transition-colors" href="/bitcoin">{t("Open")} →</Link>
          </div>
          <p className="text-xs text-muted">{wallets.length} {t("addresses followed")} · 24h: <span className={flows.netSats > 0 ? "text-good" : flows.netSats < 0 ? "text-bad" : ""}>{flows.netSats > 0 ? "+" : ""}{btc(flows.netSats)}</span> {t("net")} <Badge>{flows.txCount} tx</Badge></p>
          {big.length ? <ul className="mt-1">{big.map((x) => <BtcTxRow key={`${x.address}${x.txid}`} tx={x} wallet={wallet.get(x.address)} t={t} price={null} names={labels} />)}</ul> : <p className="mt-2 text-sm text-muted"><T s={"Nothing big recorded yet."} /></p>}
        </div>
      </div>
    </section>
  );
}
