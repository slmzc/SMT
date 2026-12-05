import Link from "next/link";
import type { Metadata } from "next";
import { PERP_EVENT_KINDS, aggregateByCoin, type PerpEvent, type PerpEventKind, type PerpTrader } from "@smia/shared";
import { CopyButton } from "@/components/copy-button";
import { T } from "@/components/t";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { seedDemoPerps } from "@/lib/perps";
import { getConfig, getPerpRepository } from "@/lib/repository";
import { EventRow, nameOf } from "@/components/perp-parts";
import { addTraderAction, checkNowAction, refreshLeaderboardAction, traderAction } from "./actions";

export const metadata: Metadata = { title: "Top trader perps" };
export const dynamic = "force-dynamic";

const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: Math.abs(n) >= 1000 ? "compact" : "standard", maximumSignificantDigits: 3 }).format(n)}`);
export default async function PerpsPage({ searchParams }: { searchParams?: Promise<{ saved?: string; error?: string; kind?: string }> }) {
  const sp = (await searchParams) ?? {};
  const t = await getT();
  const demo = getConfig().mode !== "live";
  const repo = getPerpRepository();
  if (demo) await seedDemoPerps(repo);
  const kind = (PERP_EVENT_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as PerpEventKind) : undefined;
  let traders: PerpTrader[] = [], positions: Awaited<ReturnType<typeof repo.listPositions>> = [], events: PerpEvent[] = [], problem: string | null = null;
  try {
    [traders, positions, events] = await Promise.all([repo.listTraders(), repo.listPositions(), repo.listEvents({ kind, limit: 60 })]);
  } catch {
    problem = "Top trader data could not be read. Apply migration 0040 in Supabase, then reload.";
  }
  const names = new Map(traders.map((x) => [x.address, nameOf(x)]));
  const activeSet = new Set(traders.filter((x) => x.active).map((x) => x.address));
  const book = aggregateByCoin(positions.filter((p) => activeSet.has(p.address))).slice(0, 12);
  const biggest = [...positions].filter((p) => activeSet.has(p.address)).sort((a, b) => b.positionValue - a.positionValue).slice(0, 12);

  return (
    <div className="space-y-6">
      <PageHeader title={<T s={"Top trader perps"} />} subtitle={<T s={"The biggest long and short perpetual positions of leaderboard traders on Hyperliquid, and what they open, close or change."} />} />
      {demo ? <Notice tone="warn" title={<T s={"Synthetic examples"} />}><T s={"Demo mode: everything here is made up. Live mode reads public Hyperliquid data."} /></Notice> : null}
      {sp.saved ? <Notice tone="good" title={<T s={"Done"} />}>{t(sp.saved)}</Notice> : null}
      {sp.error ? <Notice tone="bad" title={<T s={"Not done"} />}>{sp.error}</Notice> : null}
      {problem ? <Notice tone="bad" title={<T s={"Not available"} />}>{t(problem)}</Notice> : null}
      <Notice title={<T s={"What this is"} />}>
        <T s={"hyperscan.com is an explorer for HyperEVM; perpetual positions live on Hyperliquid itself, so they are read from Hyperliquid's public API. 'Smart' means the app's own screen of the public leaderboard (large account, in profit this month and overall), not a forecast. Positions are read at each check, so what happens between two checks is not seen, and a position that disappears may be closed or liquidated."} />
      </Notice>

      <section className="card card-pad space-y-2" aria-labelledby="own-h">
        <h2 id="own-h" className="font-semibold"><T s={"Follow a wallet of your own"} /></h2>
        <p className="text-sm text-muted"><T s={"Add any Hyperliquid wallet address and name it (whose it is). Its positions are kept and every change is told, the same as for the leaderboard traders."} /></p>
        <form action={addTraderAction} className="flex flex-wrap items-end gap-2 ">
          <label className="text-sm">{t("Wallet address")}<input name="address" required className="input mt-1 block w-80 max-w-full font-mono" placeholder="0x…" /></label>
          <label className="text-sm">{t("name")}<input name="label" required maxLength={40} className="input mt-1 block w-44" /></label>
          <button className="btn" type="submit">{t("Follow this wallet")}</button>
        </form>
      </section>

      <section className="card card-pad space-y-3" aria-labelledby="book-h">
        <h2 id="book-h" className="font-semibold"><T s={"How the followed traders are positioned"} /></h2>
        {book.length ? (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase text-muted"><th className="py-1 pr-3">{t("Market")}</th><th className="pr-3">{t("Long")}</th><th className="pr-3">{t("Short")}</th><th className="pr-3">{t("Long share")}</th><th>{t("Unrealized")}</th></tr></thead>
            <tbody>{book.map((b) => (
              <tr key={b.coin} className="border-t border-line tabular-nums">
                <td className="py-1.5 pr-3 font-semibold">{b.coin}</td>
                <td className="pr-3 text-good">{usd(b.longValue)} <span className="text-xs text-muted">({b.longTraders})</span></td>
                <td className="pr-3 text-bad">{usd(b.shortValue)} <span className="text-xs text-muted">({b.shortTraders})</span></td>
                <td className="pr-3">{b.longPct}%</td><td>{usd(b.unrealizedPnl)}</td>
              </tr>))}</tbody>
          </table></div>
        ) : <p className="text-sm text-muted"><T s={"No positions stored yet. Press 'Check now' once traders are followed."} /></p>}
      </section>

      <section className="card card-pad space-y-2" aria-labelledby="big-h">
        <h2 id="big-h" className="font-semibold"><T s={"Biggest open positions"} /></h2>
        <ul>{biggest.map((p) => (
          <li key={`${p.address}${p.coin}`} className="flex flex-wrap items-center gap-x-2 border-t border-line py-1.5 text-sm first:border-t-0">
            <Badge tone={p.side === "long" ? "good" : "bad"}>{t(p.side.toUpperCase())}</Badge>
            <span className="font-semibold">{p.coin}</span><span className="tabular-nums">{usd(p.positionValue)}</span>
            {p.leverage !== null ? <span className="text-xs text-muted">{p.leverage}× {p.leverageType ?? ""}</span> : null}
            <Link className="hover:text-accent hover:underline" href={`/perps/${p.address}`}>{names.get(p.address) ?? p.address}</Link>
            <span className="text-xs text-muted">{t("entry")} {p.entryPx ?? "—"} · {t("PnL")} {usd(p.unrealizedPnl)} · {t("open since")} {formatDateTime(p.firstSeenAt)}</span>
          </li>))}</ul>
      </section>

      <section className="card card-pad space-y-2" aria-labelledby="ev-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="ev-h" className="font-semibold"><T s={"Recent changes"} /></h2>
          <Link className={`btn ${kind ? "" : "btn-primary"}`} href="/perps">{t("All")}</Link>
          {PERP_EVENT_KINDS.map((k) => <Link key={k} className={`btn ${kind === k ? "btn-primary" : ""}`} href={`/perps?kind=${k}`}>{t(k.toUpperCase())}</Link>)}
        </div>
        {events.length ? <ul>{events.map((e) => <EventRow key={e.id} e={e} name={names.get(e.address) ?? e.address} t={t} />)}</ul> : <p className="text-sm text-muted"><T s={"Nothing changed yet. The first reading of a trader is only a starting point."} /></p>}
      </section>

      <section className="card card-pad space-y-3" aria-labelledby="tr-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="tr-h" className="font-semibold"><T s={"Followed traders"} /> ({traders.length})</h2>
          <form action={checkNowAction}><button className="btn btn-primary" type="submit">{t("Check now")}</button></form>
          <form action={refreshLeaderboardAction}><button className="btn" type="submit">{t("Update the list from the leaderboard")}</button></form>
        </div>
        <ul className="space-y-2">{traders.map((x) => (
          <li key={x.address} className="rounded-lg border border-line p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Link className="font-semibold hover:text-accent hover:underline" href={`/perps/${x.address}`}>{nameOf(x)}</Link>
              <span className="font-mono text-xs text-muted">{x.address.slice(0, 10)}…{x.address.slice(-6)}</span><CopyButton value={x.address} />
              <Badge tone={x.source === "manual" ? "info" : "neutral"}>{x.source === "manual" ? t("added by you") : `${t("leaderboard")} #${x.rank ?? "—"}`}</Badge>
              {!x.active ? <Badge tone="warn">{t("paused")}</Badge> : null}
              {x.lastError ? <Badge tone="bad" title={x.lastError}>{t("last check failed")}</Badge> : null}
            </div>
            <p className="mt-1 text-xs text-muted">{t("Account")} {usd(x.accountValue)} · {t("month profit")} {usd(x.pnlMonth)} · {t("all-time profit")} {usd(x.pnlAllTime)} · {t("checked")} {x.lastCheckedAt ? formatDateTime(x.lastCheckedAt) : "—"}</p>
            <form action={traderAction} className="mt-1.5 flex flex-wrap items-center gap-2">
              <input type="hidden" name="address" value={x.address} />
              <input name="label" defaultValue={x.label ?? ""} maxLength={40} placeholder={t("name")} className="input w-40" aria-label={t("name")} />
              <button className="btn" name="op" value="rename" type="submit">{t("Save name")}</button>
              <button className="btn" name="op" value={x.active ? "pause" : "resume"} type="submit">{x.active ? t("Pause") : t("Resume")}</button>
              <button className="btn" name="op" value="remove" type="submit">{t("Remove with its history")}</button>
            </form>
          </li>))}</ul>
      </section>
    </div>
  );
}
