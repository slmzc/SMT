import type { Metadata } from "next";
import Link from "next/link";
import { CANDIDATE_STATUSES, CHAINS, WALLET_SORT_KEYS, WALLET_STATUSES, parseWalletQuery } from "@smia/shared";
import { getRepository } from "@/lib/repository";
import { AddWalletForm } from "@/components/add-wallet-form";
import { ImportWallets } from "@/components/import-wallets";
import { bulkWalletStatusPlain, findWalletNamesAction } from "./actions";
import { WalletTable } from "@/components/wallet-table";
import { PageHeader } from "@/components/ui";
import { T, TOption } from "@/components/t";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = { title: "Wallet Database" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SORT_LABEL: Record<(typeof WALLET_SORT_KEYS)[number], string> = {
  last_seen: "Last seen", first_seen: "First seen", score: "Score", confidence: "Confidence", risk: "Risk", address: "Address", discoveries: "Sources",
};

export default async function WalletsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = parseWalletQuery(await searchParams);
  // D8: rejected candidates are hidden from the default Wallet Database view; choosing a candidate status shows them.
  const hidesRejected = !q.candidateStatus;
  const data = await (await getRepository()).listWallets({ ...q, ...(hidesRejected ? { hideRejectedCandidates: true } : {}) });
  return (
    <>
      <PageHeader
        title={<T s={"Wallet Database"} />}
        subtitle={<T s={"One canonical record per chain + address. Every wallet keeps its discovery provenance, tags, notes and score history. Archived or excluded wallets never reactivate automatically."} />}
        actions={<LiveRefresh seconds={60} />}
      />
      <div className="space-y-4">
        <AddWalletForm />
        <ImportWallets />

        <div className="flex flex-wrap gap-2">
          <a className="btn" href="/api/wallets/export" download><T s={"Export CSV"} /></a>
          <form action={findWalletNamesAction}><button className="btn" type="submit"><T s={"Find .sns names for saved wallets"} /></button></form>
        </div>

        <form method="get" className="card card-pad grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_repeat(4,1fr)_1.5fr_auto] lg:items-end" role="search" aria-label="Filter wallets">
          <div>
            <label className="label" htmlFor="f-q"><T s={"Search"} /></label>
            <input id="f-q" name="q" defaultValue={q.q} placeholder="Address, label or tag" className="input" />
          </div>
          <div>
            <label className="label" htmlFor="f-chain"><T s={"Chain"} /></label>
            <select id="f-chain" name="chain" defaultValue={q.chain ?? ""} className="input">
              <TOption value="" s={"All"} />
              {CHAINS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="f-status"><T s={"Status"} /></label>
            <select id="f-status" name="status" defaultValue={q.status ?? "active"} className="input">
              {WALLET_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              <TOption value="all" s={"all"} />
            </select>
          </div>
          <div>
            <label className="label" htmlFor="f-cand"><T s={"Candidate"} /></label>
            <select id="f-cand" name="candidateStatus" defaultValue={q.candidateStatus ?? ""} className="input">
              <TOption value="" s={"Default (rejected hidden)"} />
              {CANDIDATE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              <TOption value="none" s={"no candidate"} />
            </select>
          </div>
          <div>
            <label className="label" htmlFor="f-tag"><T s={"Tag"} /></label>
            <input id="f-tag" name="tag" defaultValue={q.tag} placeholder="exact tag" className="input" />
          </div>
          <div>
            <label className="label" htmlFor="f-sort"><T s={"Sort"} /></label>
            <div className="flex gap-1.5">
              <select id="f-sort" name="sort" defaultValue={q.sort ?? "last_seen"} className="input">
                {WALLET_SORT_KEYS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
              </select>
              <select name="dir" aria-label="Direction" defaultValue={q.dir ?? "desc"} className="input w-20">
                <option value="desc">↓</option>
                <option value="asc">↑</option>
              </select>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-1">
            <button className="btn btn-primary" type="submit"><T s={"Apply"} /></button>
            <Link href="/wallets" className="btn"><T s={"Reset"} /></Link>
          </div>
          <div className="flex flex-wrap gap-4 text-sm sm:col-span-2 lg:col-span-7">
            <label className="flex items-center gap-2"><input type="checkbox" name="watchlisted" value="1" defaultChecked={q.watchlisted} /> Watchlisted only</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="monitored" value="1" defaultChecked={q.monitored} /> Monitored only</label>
            <label className="flex items-center gap-2">Min score <input type="number" name="minScore" min={0} max={100} defaultValue={q.minScore} className="input w-20" /></label>
          </div>
        </form>

        {hidesRejected ? (
          <p className="text-xs text-muted">
            Wallets whose discovery candidate was rejected are hidden here. <Link className="text-accent hover:underline" href="/wallets?candidateStatus=rejected"><T s={"Show rejected candidates"} /></Link>
          </p>
        ) : null}

        <form action={bulkWalletStatusPlain} className="space-y-2">
          <WalletTable data={data} q={q} />
          <div className="flex flex-wrap items-center gap-2">
            <select name="status" className="input w-40" defaultValue="archived" aria-label="Bulk status">
              <TOption value="archived" s={"archive selected"} />
              <TOption value="excluded" s={"exclude selected"} />
              <TOption value="active" s={"reactivate selected"} />
            </select>
            <input name="reason" className="input w-64" placeholder="Optional reason" maxLength={300} />
            <button type="submit" className="btn"><T s={"Apply bulk status"} /></button>
          </div>
        </form>
      </div>
    </>
  );
}
