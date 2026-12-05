import type { Metadata } from "next";
import Link from "next/link";
import { PERP_EVENT_KINDS, aggregateByCoin, perpEntityCards, type PerpEvent, type PerpEventKind, type PerpTrader } from "@smia/shared";
import { AutoCheck } from "@/components/auto-check";
import { CopyButton } from "@/components/copy-button";
import { EntityCard } from "@/components/entity-card";
import { EventRow, nameOf } from "@/components/perp-parts";
import { T } from "@/components/t";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { seedDemoPerps } from "@/lib/perps";
import { getConfig, getPerpRepository } from "@/lib/repository";
import { addTraderAction, autoCheckPerpsAction, checkNowAction, refreshLeaderboardAction, traderAction } from "./actions";

export const metadata: Metadata = { title: "Top position holders" };
export const dynamic = "force-dynamic";

const usd = (n: number | null) => (n === null ? "—" : `${n < 0 ? "-" : ""}$${new Intl.NumberFormat("en-US", { notation: Math.abs(n) >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(Math.abs(n))}`);
const px = (n: number | null) => (n === null ? "—" : `$${n >= 100 ? n.toLocaleString("en-US", { maximumFractionDigits: 0 }) : n.toPrecision(4)}`);
const FULL_CARDS = 10;
const EVENTS_PER_ADDRESS = 8;

export default async function PerpsPage({ searchParams }: { searchParams?: Promise<{ saved?: string; error?: string; kind?: string }> }) {
  const sp = (await searchParams) ?? {};
  const t = await getT();
  const demo = getConfig().mode !== "live";
  const repo = getPerpRepository();
  if (demo) await seedDemoPerps(repo);
  const kind = (PERP_EVENT_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as PerpEventKind) : undefined;
  let traders: PerpTrader[] = [], positions: Awaited<ReturnType<typeof repo.listPositions>> = [], events: PerpEvent[] = [], problem: string | null = null;
  try {
    [traders, positions, events] = await Promise.all([repo.listTraders(), repo.listPositions(), repo.listEvents({ kind, limit: 400 })]);
  } catch {
    problem = "Position data could not be read. Apply migration 0040 in Supabase, then reload.";
  }
  const byAddr = new Map(traders.map((x) => [x.address, x]));
  const cards = perpEntityCards(traders.filter((x) => x.active), positions);
  const cardOf = new Map(cards.flatMap((c) => c.addresses.map((a) => [a, c.key] as const)));
  const book = aggregateByCoin(positions.filter((p) => byAddr.get(p.address)?.active)).slice(0, 12);
  const eventsOf = new Map<string, PerpEvent[]>();
  for (const e of events) { const k = cardOf.get(e.address) ?? e.address; eventsOf.set(k, [...(eventsOf.get(k) ?? []), e]); }

  const card = (c: (typeof cards)[number]) => {
    const x = byAddr.get(c.address)!;
    const label = nameOf(x);
    const mine = eventsOf.get(c.key) ?? [];
    return (
      <EntityCard key={c.key} name={<Link className="hover:text-accent hover:underline" href={`/perps/${c.address}`}>{label}</Link>} badge="HYPERLIQUID" addressCount={c.addresses.length > 1 ? c.addresses.length : undefined} value={usd(c.accountValue)}
        tags={[
          x.labelSource === "user" || x.source === "manual" ? <Badge key="u" tone="info">{t("your name")}</Badge> : x.label ? <Badge key="a">{t("automatic name")}</Badge> : <Badge key="n" tone="warn">{t("not named")}</Badge>,
          x.source === "leaderboard" ? <Badge key="r">{t("leaderboard")} #{x.rank ?? "—"}</Badge> : <Badge key="m">{t("added by you")}</Badge>,
          ...c.addresses.slice(0, 6).map((a) => <span key={a} className="inline-flex items-center gap-1 font-mono text-xs text-muted"><Link className="hover:text-accent hover:underline" href={`/perps/${a}`}>{a.slice(0, 8)}…{a.slice(-6)}</Link><CopyButton value={a} /></span>),
          ...(c.addresses.length > 6 ? [<span key="more" className="text-xs text-muted">+{c.addresses.length - 6}</span>] : []),
        ]}
        subtitle={`${t("Positions")} ${usd(c.totalNotional)} · ${t("Unrealized")} ${usd(c.unrealizedPnl)} · ${t("checked")} ${x.lastCheckedAt ? formatDateTime(x.lastCheckedAt) : "—"}`}>
        {c.positions.length ? (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase text-muted"><th className="py-1 pr-3">{t("Asset")}</th>{c.addresses.length > 1 ? <th className="pr-3">{t("Address")}</th> : null}<th className="pr-3">{t("Side")}</th><th className="pr-3">{t("Price")}</th><th className="pr-3">{t("Holdings")}</th><th className="pr-3">{t("Value")}</th><th className="pr-3">{t("Unrealized")}</th><th>{t("Leverage")}</th></tr></thead>
            <tbody>{c.positions.map((p) => (
              <tr key={`${p.address}${p.coin}`} className="border-t border-line tabular-nums">
                <td className="py-1.5 pr-3 font-semibold">{p.coin}</td>
                {c.addresses.length > 1 ? <td className="pr-3 font-mono text-xs text-muted">{p.address.slice(0, 6)}…{p.address.slice(-4)}</td> : null}
                <td className="pr-3"><Badge tone={p.side === "long" ? "good" : "bad"}>{t(p.side.toUpperCase())}</Badge></td>
                <td className="pr-3">{px(p.markPx)}</td><td className="pr-3">{p.size.toLocaleString("en-US", { maximumSignificantDigits: 5 })}</td>
                <td className="pr-3">{usd(p.positionValue)}</td><td className={`pr-3 ${(p.unrealizedPnl ?? 0) >= 0 ? "text-good" : "text-bad"}`}>{usd(p.unrealizedPnl)}</td>
                <td className="text-xs text-muted">{p.leverage ?? "—"}× {p.leverageType ?? ""}</td>
              </tr>))}</tbody>
          </table>
        ) : <p className="text-sm text-muted"><T s={"No open positions at the last check."} /></p>}
        {c.name ? (
          <details className="mt-3 border-t border-line pt-2 text-sm">
            <summary className="cursor-pointer text-xs font-medium">{t("Add more addresses to this entity")}</summary>
            <form action={addTraderAction} className="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="label" value={c.name} />
              <textarea name="addresses" required rows={2} className="input block w-96 max-w-full font-mono" placeholder="0x…" aria-label={t("Wallet addresses (one or many, one per line)")} />
              <button className="btn" type="submit">{t("Add")}</button>
            </form>
          </details>
        ) : null}
        <div className="mt-3 border-t border-line pt-2">
          <h4 className="text-xs font-semibold uppercase text-muted"><T s={"Position changes"} /> ({mine.length})</h4>
          {mine.length ? (
            <>
              <ul>{mine.slice(0, EVENTS_PER_ADDRESS).map((e) => <EventRow key={e.id} e={e} name={nameOf(byAddr.get(e.address) ?? x)} t={t} />)}</ul>
              {mine.length > EVENTS_PER_ADDRESS ? <Link className="text-xs text-accent hover:underline" href={`/perps/${c.address}`}>{t("All changes of this address")} ({mine.length})</Link> : null}
            </>
          ) : <p className="text-sm text-muted"><T s={"Nothing changed yet. The first reading of a trader is only a starting point."} /></p>}
        </div>
      </EntityCard>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader title={<T s={"Top position holders"} />} subtitle={<T s={"The biggest long and short perpetual positions of leaderboard traders on Hyperliquid, and what they open, close or change."} />} actions={<AutoCheck action={autoCheckPerpsAction} />} />
      {demo ? <Notice tone="warn" title={<T s={"Synthetic examples"} />}><T s={"Demo mode: everything here is made up. Live mode reads public Hyperliquid data."} /></Notice> : null}
      {sp.saved ? <Notice tone="good" title={<T s={"Done"} />}>{t(sp.saved)}</Notice> : null}
      {sp.error ? <Notice tone="bad" title={<T s={"Not done"} />}>{sp.error}</Notice> : null}
      {problem ? <Notice tone="bad" title={<T s={"Not available"} />}>{t(problem)}</Notice> : null}

      <section className="space-y-3" aria-labelledby="cards-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="cards-h" className="font-semibold"><T s={"Top position holders"} /> <span className="text-xs font-normal text-muted">({t("named ones first")})</span></h2>
          <span className="text-xs text-muted">{t("Show changes")}:</span>
          <Link className={`btn ${kind ? "" : "btn-primary"}`} href="/perps">{t("All")}</Link>
          {PERP_EVENT_KINDS.map((k) => <Link key={k} className={`btn ${kind === k ? "btn-primary" : ""}`} href={`/perps?kind=${k}`}>{t(k.toUpperCase())}</Link>)}
        </div>
        {cards.slice(0, FULL_CARDS).map(card)}
        {cards.length > FULL_CARDS ? (
          <details className="card card-pad">
            <summary className="cursor-pointer text-sm font-medium">{t("More followed traders")} ({cards.length - FULL_CARDS})</summary>
            <div className="mt-3 space-y-3">{cards.slice(FULL_CARDS).map(card)}</div>
          </details>
        ) : null}
        {!cards.length ? <p className="text-sm text-muted"><T s={"No traders are followed yet. Press 'Update the list from the leaderboard' below."} /></p> : null}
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

      <section className="card card-pad space-y-2" aria-labelledby="own-h">
        <h2 id="own-h" className="font-semibold"><T s={"Follow a wallet of your own"} /></h2>
        <p className="text-sm text-muted"><T s={"Add Hyperliquid wallet addresses and name them (whose they are). A person or firm with several wallets: paste them all with one name and they show as one entity. Positions are kept and every change is told, the same as for the leaderboard traders."} /></p>
        <form action={addTraderAction} className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{t("Wallet addresses (one or many, one per line)")}<textarea name="addresses" required rows={3} className="input mt-1 block w-96 max-w-full font-mono" placeholder="0x…" /></label>
          <label className="text-sm">{t("name")}<input name="label" required maxLength={40} className="input mt-1 block w-44" /></label>
          <button className="btn" type="submit">{t("Follow this wallet")}</button>
        </form>
      </section>

      <section className="card card-pad space-y-3" aria-labelledby="tr-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="tr-h" className="font-semibold"><T s={"Followed traders"} /> ({traders.length})</h2>
          <form action={checkNowAction}><button className="btn btn-primary" type="submit">{t("Check now")}</button></form>
          <form action={refreshLeaderboardAction}><button className="btn" type="submit">{t("Update the list from the leaderboard")}</button></form>
        </div>
        <p className="text-xs text-muted"><T s={"Names are filled in automatically from the leaderboard and from the labels the app already holds. Your own name always wins; a name you remove does not come back by itself."} /></p>
        <ul className="space-y-2">{traders.map((x) => (
          <li key={x.address} className="rounded-lg border border-line p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Link className="font-semibold hover:text-accent hover:underline" href={`/perps/${x.address}`}>{nameOf(x)}</Link>
              <span className="font-mono text-xs text-muted">{x.address.slice(0, 10)}…{x.address.slice(-6)}</span><CopyButton value={x.address} />
              {x.label ? <Badge tone={x.labelSource === "user" ? "info" : "neutral"}>{x.labelSource === "user" ? t("your name") : t("automatic name")}</Badge> : null}
              <Badge tone={x.source === "manual" ? "info" : "neutral"}>{x.source === "manual" ? t("added by you") : `${t("leaderboard")} #${x.rank ?? "—"}`}</Badge>
              {!x.active ? <Badge tone="warn">{t("paused")}</Badge> : null}
              {x.lastError ? <Badge tone="bad" title={x.lastError}>{t("last check failed")}</Badge> : null}
            </div>
            <p className="mt-1 text-xs text-muted">{t("Account")} {usd(x.accountValue)} · {t("month profit")} {usd(x.pnlMonth)} · {t("all-time profit")} {usd(x.pnlAllTime)} · {t("checked")} {x.lastCheckedAt ? formatDateTime(x.lastCheckedAt) : "—"}</p>
            <form action={traderAction} className="mt-1.5 flex flex-wrap items-center gap-2">
              <input type="hidden" name="address" value={x.address} />
              <input name="label" defaultValue={x.label ?? ""} maxLength={40} placeholder={t("name")} className="input w-40" aria-label={t("name")} />
              <button className="btn" name="op" value="rename" type="submit">{t("Save name")}</button>
              {x.label ? <button className="btn" name="op" value="unname" type="submit">{t("Remove name")}</button> : null}
              <button className="btn" name="op" value={x.active ? "pause" : "resume"} type="submit">{x.active ? t("Pause") : t("Resume")}</button>
              <button className="btn" name="op" value="remove" type="submit">{t("Remove with its history")}</button>
            </form>
          </li>))}</ul>
      </section>
    </div>
  );
}
