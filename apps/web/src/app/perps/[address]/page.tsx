import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isPerpAddress } from "@smia/shared";
import { CopyButton } from "@/components/copy-button";
import { T } from "@/components/t";
import { Badge, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { getPerpRepository } from "@/lib/repository";
import { EventRow, nameOf } from "@/components/perp-parts";

export const metadata: Metadata = { title: "Top position holders" };
export const dynamic = "force-dynamic";

const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: Math.abs(n) >= 1000 ? "compact" : "standard", maximumSignificantDigits: 3 }).format(n)}`);

export default async function PerpTraderPage({ params }: { params: Promise<{ address: string }> }) {
  const address = (await params).address.toLowerCase();
  if (!isPerpAddress(address)) notFound();
  const t = await getT();
  const repo = getPerpRepository();
  const trader = (await repo.listTraders()).find((x) => x.address === address);
  if (!trader) notFound();
  const [positions, events, history] = await Promise.all([repo.listPositions(address), repo.listEvents({ address, limit: 200 }), repo.listHistory(address, 60)]);
  const sorted = [...positions].sort((a, b) => b.positionValue - a.positionValue);
  return (
    <div className="space-y-6">
      <PageHeader title={nameOf(trader)} subtitle={<span className="inline-flex items-center gap-2 font-mono text-xs">{address}<CopyButton value={address} /></span>} actions={<Link className="btn" href="/perps">{t("Back to Top position holders")}</Link>} />
      <section className="card card-pad space-y-2" aria-labelledby="pos-h">
        <h2 id="pos-h" className="font-semibold"><T s={"Open positions at the last check"} /> <span className="text-xs font-normal text-muted">{trader.lastCheckedAt ? formatDateTime(trader.lastCheckedAt) : ""}</span></h2>
        {sorted.length ? <ul>{sorted.map((p) => (
          <li key={p.coin} className="flex flex-wrap items-center gap-x-2 border-t border-line py-1.5 text-sm first:border-t-0">
            <Badge tone={p.side === "long" ? "good" : "bad"}>{t(p.side.toUpperCase())}</Badge><span className="font-semibold">{p.coin}</span>
            <span className="tabular-nums">{usd(p.positionValue)}</span>
            <span className="text-xs text-muted">{p.leverage ?? "—"}× {p.leverageType ?? ""} · {t("entry")} {p.entryPx ?? "—"} · {t("liquidation")} {p.liquidationPx ?? "—"} · {t("PnL")} {usd(p.unrealizedPnl)} · {t("open since")} {formatDateTime(p.firstSeenAt)}</span>
          </li>))}</ul> : <p className="text-sm text-muted"><T s={"No open positions at the last check."} /></p>}
      </section>
      <section className="card card-pad space-y-2" aria-labelledby="hev-h">
        <h2 id="hev-h" className="font-semibold"><T s={"Everything this trader changed"} /> ({events.length})</h2>
        {events.length ? <ul>{events.map((e) => <EventRow key={e.id} e={e} name={nameOf(trader)} t={t} />)}</ul> : <p className="text-sm text-muted"><T s={"Nothing changed yet. The first reading of a trader is only a starting point."} /></p>}
      </section>
      <section className="card card-pad space-y-2" aria-labelledby="his-h">
        <h2 id="his-h" className="font-semibold"><T s={"Readings kept"} /> ({history.length})</h2>
        <ul className="text-sm">{history.map((h) => (
          <li key={h.observedAt} className="flex flex-wrap gap-x-3 border-t border-line py-1 tabular-nums first:border-t-0">
            <span className="text-xs text-muted">{formatDateTime(h.observedAt)}</span><span>{t("Account")} {usd(h.accountValue)}</span><span>{t("Positions")} {h.positions.length}</span><span>{t("Notional")} {usd(h.totalNotional)}</span>
          </li>))}</ul>
      </section>
    </div>
  );
}
