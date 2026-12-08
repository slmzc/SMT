import type { Metadata } from "next";
import Link from "next/link";
import { PERP_EVENT_KINDS, aggregateByCoin, perpEntityCards, perpEventText, type PerpEvent, type PerpEventKind, type PerpTrader } from "@smia/shared";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutoCheck } from "@/components/auto-check";
import { CardFilter } from "@/components/card-filter";
import { CopyButton } from "@/components/copy-button";
import { EntityCard } from "@/components/entity-card";
import { nameOf } from "@/components/perp-parts";
import { T } from "@/components/t";
import { Badge, Notice, PageHeader, Stat } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { seedDemoPerps } from "@/lib/perps";
import { getConfig, getPerpRepository } from "@/lib/repository";
import { addTraderAction, autoCheckPerpsAction, checkNowAction, getPinnedCoins, pinCoinAction, refreshLeaderboardAction, traderAction } from "./actions";

export const metadata: Metadata = { title: "Top position holders" };
export const dynamic = "force-dynamic";

const usd = (n: number | null) => (n === null ? "—" : `${n < 0 ? "-" : ""}$${new Intl.NumberFormat("en-US", { notation: Math.abs(n) >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(Math.abs(n))}`);
const px = (n: number | null) => (n === null ? "—" : `$${n >= 100 ? n.toLocaleString("en-US", { maximumFractionDigits: 0 }) : n.toPrecision(4)}`);
const FULL_CARDS = 10;
const SHOWN_CHANGES = 5;
const SHOWN_POSITIONS = 10;
const KIND_TONE = { opened: "good", closed: "neutral", increased: "good", reduced: "warn", flipped: "warn", leverage: "info" } as const;

type Pos = ReturnType<typeof perpEntityCards>[number]["positions"][number];

function PositionsTable({ rows, multi, t, bare }: { rows: Pos[]; multi: boolean; t: (s: string) => string; bare?: boolean }) {
  return (
    <table className="w-full text-sm">
      {bare ? null : (
        <thead><tr className="text-left text-[11px] uppercase text-muted">
          <th className="py-1 pr-3">{t("Asset")}</th><th className="pr-3">{t("Side")}</th>
          <th className="hidden pr-3 sm:table-cell">{t("Price")}</th><th className="hidden pr-3 sm:table-cell">{t("Holdings")}</th>
          <th className="pr-3 text-right">{t("Value")}</th><th className="pr-3 text-right">{t("Unrealized")}</th><th className="hidden sm:table-cell">{t("Leverage")}</th>
        </tr></thead>
      )}
      <tbody>{rows.map((p) => (
        <tr key={`${p.address}${p.coin}`} className="border-t border-line align-top tabular-nums">
          <td className="py-1.5 pr-3">
            <span className="font-semibold">{p.coin}</span>
            {multi ? <span className="ml-1.5 font-mono text-[11px] text-muted">{p.address.slice(0, 6)}…{p.address.slice(-4)}</span> : null}
            <span className="block text-[11px] text-muted sm:hidden">{px(p.markPx)} · {p.size.toLocaleString("en-US", { maximumSignificantDigits: 5 })} · {p.leverage ?? "—"}×</span>
          </td>
          <td className="pr-3"><Badge tone={p.side === "long" ? "good" : "bad"}>{t(p.side.toUpperCase())}</Badge></td>
          <td className="hidden pr-3 sm:table-cell">{px(p.markPx)}</td>
          <td className="hidden pr-3 sm:table-cell">{p.size.toLocaleString("en-US", { maximumSignificantDigits: 5 })}</td>
          <td className="pr-3 text-right font-medium">{usd(p.positionValue)}</td>
          <td className={`pr-3 text-right ${(p.unrealizedPnl ?? 0) >= 0 ? "text-good" : "text-bad"}`}>{usd(p.unrealizedPnl)}</td>
          <td className="hidden text-xs text-muted sm:table-cell">{p.leverage ?? "—"}× {p.leverageType ?? ""}</td>
        </tr>))}</tbody>
    </table>
  );
}

/** Sort events: pinned coins first, then BTC, then ETH, then rest by time. */
function sortChanges(events: PerpEvent[], pinned: string[]): PerpEvent[] {
  const pinnedSet = new Set(pinned.map((c) => c.toUpperCase()));
  const priority = (coin: string): number => {
    const c = coin.toUpperCase();
    if (pinnedSet.has(c)) return 0;
    if (c === "BTC") return 1;
    if (c === "ETH") return 2;
    return 3;
  };
  return [...events].sort((a, b) => priority(a.coin) - priority(b.coin) || b.observedAt.localeCompare(a.observedAt));
}

/** The newest changes of one entity: BTC & ETH first, pinned coins on top, rest folded. */
function ChangesBlock({ events, byAddr, fallback, pinned, t }: { events: PerpEvent[]; byAddr: Map<string, PerpTrader>; fallback: PerpTrader; pinned: string[]; t: (s: string) => string }) {
  const pinnedSet = new Set(pinned.map((c) => c.toUpperCase()));
  const sorted = sortChanges(events, pinned);
  const btcEth = sorted.filter((e) => e.coin === "BTC" || e.coin === "ETH" || pinnedSet.has(e.coin.toUpperCase()));
  const rest = sorted.filter((e) => e.coin !== "BTC" && e.coin !== "ETH" && !pinnedSet.has(e.coin.toUpperCase()));
  const row = (e: PerpEvent) => (
    <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line py-2 text-sm first:border-t-0">
      <Badge tone={KIND_TONE[e.kind]}>{t(e.kind.toUpperCase())}</Badge>
      <Link className="font-medium hover:text-accent hover:underline" href={`/perps/${e.address}`}>{nameOf(byAddr.get(e.address) ?? fallback)}</Link>
      <span className="font-mono text-xs">{perpEventText(e)}</span>
      {e.leverageAfter !== null ? <span className="text-xs text-muted">{e.leverageAfter}×</span> : null}
      {e.kind === "closed" && e.lastUnrealizedPnl !== null ? <span className="text-xs text-muted">{t("last unrealized")} {usd(e.lastUnrealizedPnl)}</span> : null}
      {e.nearLiquidation ? <Badge tone="warn" title={t("The position was close to its liquidation price at the last reading, so it may have been liquidated rather than closed.")}>{t("near liquidation")}</Badge> : null}
      <span title={pinnedSet.has(e.coin.toUpperCase()) ? t("Unpin") : t("Pin this coin")}>
        <ActionForm quiet action={pinCoinAction} className="inline-flex">
          <input type="hidden" name="coin" value={e.coin} />
          <SubmitButton className="text-xs text-muted hover:text-accent">
            {pinnedSet.has(e.coin.toUpperCase()) ? "📌" : "📍"}
          </SubmitButton>
        </ActionForm>
      </span>
      <span className="ml-auto text-xs text-muted">{formatDateTime(e.observedAt)}</span>
    </li>
  );
  return (
    <div className="mb-3 rounded-lg bg-raised/50 px-3 py-2">
      <h4 className="text-xs font-semibold uppercase text-muted">{t("Position changes")} ({events.length})</h4>
      {events.length ? (
        <>
          {btcEth.length ? (
            <div className="mb-1">
              <span className="text-[10px] font-semibold uppercase text-accent">
                {pinned.length ? `${t("Pinned")} · ` : ""}{t("BTC & ETH changes")}
              </span>
              <ul>{btcEth.slice(0, SHOWN_CHANGES).map(row)}</ul>
              {btcEth.length > SHOWN_CHANGES ? (
                <details>
                  <summary className="cursor-pointer py-1 text-xs font-medium text-accent">{t("Show earlier changes")} ({btcEth.length - SHOWN_CHANGES})</summary>
                  <ul>{btcEth.slice(SHOWN_CHANGES, 60).map(row)}</ul>
                </details>
              ) : null}
            </div>
          ) : <p className="py-1 text-xs text-muted">{t("No BTC or ETH changes yet.")}</p>}
          {rest.length ? (
            <details className="mt-1 border-t border-line pt-1">
              <summary className="cursor-pointer text-[10px] font-semibold uppercase text-muted">{t("Other changes")} ({rest.length})</summary>
              <ul>{rest.slice(0, 30).map(row)}</ul>
            </details>
          ) : null}
        </>
      ) : <p className="py-1 text-sm text-muted">{t("Nothing changed yet. The first reading of a trader is only a starting point.")}</p>}
    </div>
  );
}

export default async function PerpsPage({ searchParams }: { searchParams?: Promise<{ kind?: string }> }) {
  const sp = (await searchParams) ?? {};
  const t = await getT();
  const demo = getConfig().mode !== "live";
  const repo = getPerpRepository();
  if (demo) await seedDemoPerps(repo);
  const pinned = await getPinnedCoins();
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
  const activeAddr = new Set(traders.filter((x) => x.active).map((x) => x.address));
  const live = positions.filter((p) => activeAddr.has(p.address));
  const long = live.filter((p) => p.side === "long").reduce((n, p) => n + p.positionValue, 0), short = live.filter((p) => p.side === "short").reduce((n, p) => n + p.positionValue, 0);
  const summary = {
    notional: long + short, count: live.length, long, short, longPct: long + short > 0 ? Math.round((long / (long + short)) * 100) : 0,
    changes24: events.filter((e) => Date.now() - Date.parse(e.observedAt) < 86_400_000).length,
  };
  const eventsOf = new Map<string, PerpEvent[]>();
  for (const e of events) { const k = cardOf.get(e.address) ?? e.address; eventsOf.set(k, [...(eventsOf.get(k) ?? []), e]); }

  const card = (c: (typeof cards)[number]) => {
    const x = byAddr.get(c.address)!;
    const label = nameOf(x);
    const mine = eventsOf.get(c.key) ?? [];
    return (
      <EntityCard key={c.key} search={`${label} ${c.addresses.join(" ")} ${c.positions.map((p) => p.coin).join(" ")}`} name={<Link className="hover:text-accent hover:underline" href={`/perps/${c.address}`}>{label}</Link>} badge="HYPERLIQUID" addressCount={c.addresses.length > 1 ? c.addresses.length : undefined} value={usd(c.accountValue)}
        tags={[
          x.labelSource === "user" || x.source === "manual" ? <Badge key="u" tone="info">{t("your name")}</Badge> : x.label ? <Badge key="a">{t("automatic name")}</Badge> : <Badge key="n" tone="warn">{t("not named")}</Badge>,
          x.source === "leaderboard" ? <Badge key="r">{t("leaderboard")} #{x.rank ?? "—"}</Badge> : <Badge key="m">{t("added by you")}</Badge>,
          ...c.addresses.slice(0, 6).map((a) => <span key={a} className="inline-flex items-center gap-1 font-mono text-xs text-muted"><Link className="hover:text-accent hover:underline" href={`/perps/${a}`}>{a.slice(0, 8)}…{a.slice(-6)}</Link><CopyButton value={a} /></span>),
          ...(c.addresses.length > 6 ? [<span key="more" className="text-xs text-muted">+{c.addresses.length - 6}</span>] : []),
        ]}
        subtitle={`${t("Positions")} ${usd(c.totalNotional)} · ${t("Unrealized")} ${usd(c.unrealizedPnl)} · ${t("checked")} ${x.lastCheckedAt ? formatDateTime(x.lastCheckedAt) : "—"}`}>
        <ChangesBlock events={mine} byAddr={byAddr} fallback={x} pinned={pinned} t={t} />
        {c.positions.length ? (
          <>
            <PositionsTable rows={c.positions.slice(0, SHOWN_POSITIONS)} multi={c.addresses.length > 1} t={t} />
            {c.positions.length > SHOWN_POSITIONS ? (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs font-medium text-accent">{t("Show the other positions")} ({c.positions.length - SHOWN_POSITIONS})</summary>
                <PositionsTable rows={c.positions.slice(SHOWN_POSITIONS)} multi={c.addresses.length > 1} t={t} bare />
              </details>
            ) : null}
          </>
        ) : <p className="text-sm text-muted"><T s={"No open positions at the last check."} /></p>}
        {c.name ? (
          <details className="mt-3 border-t border-line pt-2 text-sm">
            <summary className="cursor-pointer text-xs font-medium">{t("Add more addresses to this entity")}</summary>
            <ActionForm action={addTraderAction} resetOnSuccess className="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="label" value={c.name} />
              <textarea name="addresses" required rows={2} className="input block w-96 max-w-full font-mono" placeholder="0x…" aria-label={t("Wallet addresses (one or many, one per line)")} />
              <SubmitButton>{t("Add")}</SubmitButton>
            </ActionForm>
          </details>
        ) : null}
      </EntityCard>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader title={<T s={"Top position holders"} />} subtitle={<T s={"The biggest long and short perpetual positions of leaderboard traders on Hyperliquid, and what they open, close or change."} />} actions={<AutoCheck action={autoCheckPerpsAction} />} />
      {demo ? <Notice tone="warn" title={<T s={"Synthetic examples"} />}><T s={"Demo mode: everything here is made up. Live mode reads public Hyperliquid data."} /></Notice> : null}
      {problem ? <Notice tone="bad" title={<T s={"Not available"} />}>{t(problem)}</Notice> : null}

      <section aria-label={t("Summary")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={<T s={"Followed traders"} />} value={traders.filter((x) => x.active).length} hint={`${cards.filter((c) => c.named).length} ${t("named")}`} />
        <Stat label={<T s={"Open positions"} />} value={usd(summary.notional)} hint={`${summary.count} ${t("positions")}`} />
        <Stat label={<T s={"Long share"} />} value={`${summary.longPct}%`} hint={`${t("Long")} ${usd(summary.long)} · ${t("Short")} ${usd(summary.short)}`} />
        <Stat label={<T s={"Changes in 24 hours"} />} value={summary.changes24} hint={t("opened, closed or changed")} />
      </section>

      <CardFilter />

      <section className="space-y-3" aria-labelledby="cards-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="cards-h" className="font-semibold"><T s={"Top position holders"} /> <span className="text-xs font-normal text-muted">({t("named ones first")})</span></h2>
          <span className="text-xs text-muted">{t("Show changes")}:</span>
          <Link className={`btn ${kind ? "" : "btn-primary"}`} href="/perps">{t("All")}</Link>
          {PERP_EVENT_KINDS.map((k) => <Link key={k} className={`btn ${kind === k ? "btn-primary" : ""}`} href={`/perps?kind=${k}`}>{t(k.toUpperCase())}</Link>)}
          {pinned.length ? (
            <span className="ml-2 text-xs text-muted">📌 {t("Pinned")}: {pinned.join(", ")}</span>
          ) : null}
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
        <ActionForm action={addTraderAction} resetOnSuccess className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{t("Wallet addresses (one or many, one per line)")}<textarea name="addresses" required rows={3} className="input mt-1 block w-96 max-w-full font-mono" placeholder="0x…" /></label>
          <label className="text-sm">{t("name")}<input name="label" required maxLength={40} className="input mt-1 block w-44" /></label>
          <SubmitButton>{t("Follow this wallet")}</SubmitButton>
        </ActionForm>
      </section>

      <section className="card card-pad space-y-3" aria-labelledby="tr-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="tr-h" className="font-semibold"><T s={"Followed traders"} /> ({traders.length})</h2>
          <ActionForm action={checkNowAction}><SubmitButton className="btn btn-primary">{t("Check now")}</SubmitButton></ActionForm>
          <ActionForm action={refreshLeaderboardAction}><SubmitButton>{t("Update the list from the leaderboard")}</SubmitButton></ActionForm>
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
            <ActionForm quiet action={traderAction} className="mt-1.5 flex flex-wrap items-center gap-2">
              <input type="hidden" name="address" value={x.address} />
              <input name="label" defaultValue={x.label ?? ""} maxLength={40} placeholder={t("name")} className="input w-40" aria-label={t("name")} />
              <SubmitButton name="op" value="rename">{t("Save name")}</SubmitButton>
              {x.label ? <SubmitButton name="op" value="unname">{t("Remove name")}</SubmitButton> : null}
              <SubmitButton name="op" value={x.active ? "pause" : "resume"}>{x.active ? t("Pause") : t("Resume")}</SubmitButton>
              <SubmitButton name="op" value="remove">{t("Remove with its history")}</SubmitButton>
            </ActionForm>
          </li>))}</ul>
      </section>
    </div>
  );
}
