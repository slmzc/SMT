import type { Metadata } from "next";
import Link from "next/link";
import { BTC_CATEGORIES, FLOW_WINDOWS, SATS_PER_BTC, btcAddressType, btcEntityCards, summarizeFlows, type BtcStoredTx, type BtcWallet } from "@smia/shared";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutoCheck } from "@/components/auto-check";
import { CardFilter } from "@/components/card-filter";
import { BtcTxRow, btc, shortAddr, usdOf } from "@/components/btc-parts";
import { CopyButton } from "@/components/copy-button";
import { EntityCard } from "@/components/entity-card";
import { T } from "@/components/t";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { btcPrice, seedDemoBitcoin } from "@/lib/bitcoin";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { getBtcRepository, getConfig } from "@/lib/repository";
import { getSettingValues } from "@/lib/runtime-settings";
import { addWalletAction, autoCheckBitcoinAction, checkNowAction, walletAction } from "./actions";

export const metadata: Metadata = { title: "Bitcoin wallets" };
export const dynamic = "force-dynamic";

export default async function BitcoinPage({ searchParams }: { searchParams?: Promise<{ add?: string }> }) {
  const sp = (await searchParams) ?? {};
  const t = await getT();
  const demo = getConfig().mode !== "live";
  const repo = getBtcRepository();
  if (demo) await seedDemoBitcoin(repo);
  const v = await getSettingValues();
  const bigSats = Math.round((v.btcBigTxBtc ?? 1) * SATS_PER_BTC);
  let wallets: BtcWallet[] = [], recent: BtcStoredTx[] = [], big: BtcStoredTx[] = [], problem: string | null = null;
  try {
    [wallets, recent, big] = await Promise.all([repo.listWallets(), repo.listTxs({ sinceIso: new Date(Date.now() - 30 * 86_400_000).toISOString(), limit: 5000 }), repo.listTxs({ limit: 40, minAbsSats: bigSats })]);
  } catch {
    problem = "Bitcoin data could not be read. Apply migration 0041 in Supabase, then reload.";
  }
  const price = demo ? 95_000 : await btcPrice();
  const by = new Map(wallets.map((w) => [w.address, w]));
  const names = new Map(wallets.map((w) => [w.address, w.label]));
  const cards = btcEntityCards(wallets);
  const movesOf = (c: (typeof cards)[number]) => { const set = new Set(c.wallets.map((w) => w.address)); return recent.filter((x) => set.has(x.address)); };
  const prefill = sp.add && btcAddressType(sp.add) ? sp.add : "";
  const flows = summarizeFlows(recent.filter((x) => by.has(x.address)).map((x) => ({ category: by.get(x.address)!.category, address: x.address, netSats: x.netSats, inSats: x.inSats, outSats: x.outSats, seenAt: x.firstSeenAt })), new Date());
  const cats = BTC_CATEGORIES.filter((c) => FLOW_WINDOWS.some((w) => flows[w.id][c].txCount > 0));

  return (
    <div className="space-y-6">
      <PageHeader title={<T s={"Bitcoin wallets"} />} subtitle={<T s={"Follow Bitcoin addresses you name (whales, institutions, exchanges) and see every inflow and outflow."} />} actions={<AutoCheck action={autoCheckBitcoinAction} />} />
      {demo ? <Notice tone="warn" title={<T s={"Synthetic examples"} />}><T s={"Demo mode: everything here is made up. Live mode reads public Bitcoin data."} /></Notice> : null}
      {problem ? <Notice tone="bad" title={<T s={"Not available"} />}>{t(problem)}</Notice> : null}
      <Notice title={<T s={"What this is"} />}>
        <T s={"Public Bitcoin data from a block explorer. Who owns an address is only what you wrote: the app does not guess owners. Flows are counted when the app first sees a transaction, so the first reading of a wallet is a starting point. A payment shows its net effect: change that returns to the same wallet is already taken off."} />
      </Notice>

      {cards.length > 3 ? <CardFilter placeholder={t("Filter by name or address")} /> : null}
      {cards.length ? (
        <section className="space-y-3" aria-labelledby="ent-h">
          <h2 id="ent-h" className="sr-only"><T s={"Followed entities"} /></h2>
          {cards.map((c) => (
            <EntityCard key={c.name} search={`${c.name} ${c.categories.join(" ")} ${c.wallets.map((w) => w.address).join(" ")}`} name={c.name} badge={t("FOLLOWED")} addressCount={c.wallets.length} value={c.incomplete && c.balanceSats === 0 ? null : (usdOf(c.balanceSats, price) ? `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round((c.balanceSats / SATS_PER_BTC) * (price ?? 0)))}` : btc(c.balanceSats))}
              tags={c.categories.map((k) => <Badge key={k}>₿ {t(k)}</Badge>)}
              subtitle={`${c.incomplete ? t("Some addresses have not been read yet, so the total may be short.") + " " : ""}${t("checked")} ${c.lastCheckedAt ? formatDateTime(c.lastCheckedAt) : "—"}`}>
              <div className="mb-3 rounded-lg bg-raised/50 px-3 py-2">
                <h4 className="text-xs font-semibold uppercase text-muted">{t("Recent movements")} ({movesOf(c).length})</h4>
                {movesOf(c).length ? (
                  <>
                    <ul>{movesOf(c).slice(0, 5).map((x) => <BtcTxRow key={`${x.address}${x.txid}`} tx={x} wallet={by.get(x.address)} t={t} price={price} names={names} />)}</ul>
                    {movesOf(c).length > 5 ? <details><summary className="cursor-pointer py-1 text-xs font-medium text-accent">{t("Show earlier movements")} ({movesOf(c).length - 5})</summary><ul>{movesOf(c).slice(5, 40).map((x) => <BtcTxRow key={`${x.address}${x.txid}`} tx={x} wallet={by.get(x.address)} t={t} price={price} names={names} />)}</ul></details> : null}
                  </>
                ) : <p className="py-1 text-sm text-muted">{t("No movements recorded yet. Flows appear after the wallets are read a second time.")}</p>}
              </div>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase text-muted"><th className="py-1 pr-3">{t("Asset")}</th><th className="pr-3">{t("Price")}</th><th className="pr-3">{t("Holdings")}</th><th>{t("Value")}</th></tr></thead>
                <tbody>
                  <tr className="border-t border-line tabular-nums"><td className="py-1.5 pr-3 font-semibold">₿ BTC <span className="text-xs font-normal text-muted">Bitcoin</span></td><td className="pr-3">{price ? `$${Math.round(price).toLocaleString("en-US")}` : "—"}</td><td className="pr-3">{btc(c.balanceSats)}</td><td>{usdOf(c.balanceSats, price) ?? "—"}</td></tr>
                </tbody>
              </table>
              <details className="mt-3 border-t border-line pt-2 text-sm">
                <summary className="cursor-pointer text-xs font-medium">{t("Add more addresses to this entity")}</summary>
                <ActionForm action={addWalletAction} resetOnSuccess className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="label" value={c.name} /><input type="hidden" name="category" value={c.categories[0]} />
                  <textarea name="addresses" required rows={2} className="input block w-96 max-w-full font-mono" placeholder="bc1… / 1… / 3…" aria-label={t("Bitcoin addresses (one or many, one per line)")} />
                  <SubmitButton>{t("Add")}</SubmitButton>
                </ActionForm>
              </details>
              {c.wallets.length > 1 || c.wallets[0] ? (
                <ul className="mt-3 space-y-1 border-t border-line pt-2 text-xs">{c.wallets.map((w) => (
                  <li key={w.address} className="flex flex-wrap items-center gap-2"><Link className="font-mono hover:text-accent hover:underline" href={`/bitcoin/${w.address}`}>{shortAddr(w.address)}</Link><CopyButton value={w.address} /><span className="tabular-nums">{w.balanceSats === null ? "—" : btc(w.balanceSats)}</span>{!w.active ? <Badge tone="warn">{t("paused")}</Badge> : null}</li>))}</ul>
              ) : null}
            </EntityCard>))}
        </section>
      ) : null}

      <section className="card card-pad space-y-2" aria-labelledby="add-h">
        <h2 id="add-h" className="font-semibold"><T s={"Follow a Bitcoin wallet"} /></h2>
        <p className="text-sm text-muted"><T s={"A person or firm with several addresses: paste them all with one name and they show as one entity."} /></p>
        <ActionForm action={addWalletAction} resetOnSuccess className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{t("Bitcoin addresses (one or many, one per line)")}<textarea name="addresses" required rows={3} defaultValue={prefill} className="input mt-1 block w-96 max-w-full font-mono" placeholder="bc1… / 1… / 3…" /></label>
          <label className="text-sm">{t("name")}<input name="label" required maxLength={60} className="input mt-1 block w-48" /></label>
          <label className="text-sm">{t("Type")}
            <select name="category" className="input mt-1 block w-40" defaultValue="whale">{BTC_CATEGORIES.map((c) => <option key={c} value={c}>{t(c)}</option>)}</select>
          </label>
          <SubmitButton className="btn btn-primary">{t("Follow this wallet")}</SubmitButton>
        </ActionForm>
      </section>

      <section className="card card-pad space-y-3" aria-labelledby="flow-h">
        <h2 id="flow-h" className="font-semibold"><T s={"Inflow and outflow of the followed wallets"} /></h2>
        {cats.length ? (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase text-muted"><th className="py-1 pr-3">{t("Type")}</th>{FLOW_WINDOWS.map((w) => <th key={w.id} className="pr-3">{w.id}</th>)}</tr></thead>
            <tbody>{[...cats, "all" as const].map((c) => (
              <tr key={c} className="border-t border-line align-top tabular-nums">
                <td className="py-1.5 pr-3 font-semibold">{c === "all" ? t("All followed") : t(c)}</td>
                {FLOW_WINDOWS.map((w) => {
                  const f = flows[w.id][c];
                  return (
                    <td key={w.id} className="pr-3">
                      <div className={f.netSats > 0 ? "text-good" : f.netSats < 0 ? "text-bad" : ""}>{f.netSats > 0 ? "+" : ""}{btc(f.netSats)}</div>
                      <div className="text-[11px] text-muted">{t("in")} {btc(f.inSats)} · {t("out")} {btc(f.outSats)} · {f.txCount} tx{usdOf(f.netSats, price) ? ` · ~${usdOf(f.netSats, price)}` : ""}</div>
                    </td>
                  );
                })}
              </tr>))}</tbody>
          </table></div>
        ) : <p className="text-sm text-muted"><T s={"No movements recorded yet. Flows appear after the wallets are read a second time."} /></p>}
        <p className="text-xs text-muted"><T s={"A transfer between two followed wallets is counted on both sides, so the 'All followed' line can double count it."} /></p>
      </section>

      <section className="card card-pad space-y-2" aria-labelledby="big-h">
        <h2 id="big-h" className="font-semibold"><T s={"Big movements"} /> <span className="text-xs font-normal text-muted">({t("at least")} {v.btcBigTxBtc ?? 1} BTC)</span></h2>
        {big.length ? <ul>{big.map((x) => <BtcTxRow key={`${x.address}${x.txid}`} tx={x} wallet={by.get(x.address)} t={t} price={price} names={names} />)}</ul> : <p className="text-sm text-muted"><T s={"Nothing big recorded yet."} /></p>}
      </section>

      <section className="card card-pad space-y-3" aria-labelledby="w-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="w-h" className="font-semibold"><T s={"Followed wallets"} /> ({wallets.length})</h2>
          <ActionForm action={checkNowAction}><SubmitButton className="btn btn-primary">{t("Check now")}</SubmitButton></ActionForm>
          {price ? <span className="text-xs text-muted">BTC ${Math.round(price).toLocaleString("en-US")}</span> : null}
        </div>
        <ul className="space-y-2">{wallets.map((w) => (
          <li key={w.address} className="rounded-lg border border-line p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Link className="font-semibold hover:text-accent hover:underline" href={`/bitcoin/${w.address}`}>{w.label}</Link>
              <Badge>{t(w.category)}</Badge>
              <span className="font-mono text-xs text-muted">{shortAddr(w.address)}</span><CopyButton value={w.address} />
              {!w.active ? <Badge tone="warn">{t("paused")}</Badge> : null}
              {w.lastError ? <Badge tone="bad" title={w.lastError}>{t("last check failed")}</Badge> : null}
            </div>
            <p className="mt-1 text-xs text-muted">{t("Balance")} {w.balanceSats === null ? "—" : btc(w.balanceSats)}{w.balanceSats !== null && usdOf(w.balanceSats, price) ? ` (~${usdOf(w.balanceSats, price)})` : ""} · {w.txCount ?? "—"} tx · {t("checked")} {w.lastCheckedAt ? formatDateTime(w.lastCheckedAt) : "—"}</p>
            <ActionForm quiet action={walletAction} className="mt-1.5 flex flex-wrap items-center gap-2">
              <input type="hidden" name="address" value={w.address} />
              <input name="label" defaultValue={w.label} required maxLength={60} className="input w-40" aria-label={t("name")} />
              <select name="category" defaultValue={w.category} className="input w-32" aria-label={t("Type")}>{BTC_CATEGORIES.map((c) => <option key={c} value={c}>{t(c)}</option>)}</select>
              <SubmitButton name="op" value="rename">{t("Save name")}</SubmitButton>
              <SubmitButton name="op" value={w.active ? "pause" : "resume"}>{w.active ? t("Pause") : t("Resume")}</SubmitButton>
              <SubmitButton name="op" value="remove">{t("Remove with its history")}</SubmitButton>
            </ActionForm>
          </li>))}</ul>
      </section>
    </div>
  );
}
