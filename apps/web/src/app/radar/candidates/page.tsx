import type { Metadata } from "next";
import Link from "next/link";
import { CANDIDATE_SORT_KEYS, CANDIDATE_STATUSES, parseCandidateQuery } from "@smia/shared";
import { getConfig, getDiscoveryRepository, getRepository } from "@/lib/repository";
import { candidateEmptyView, candidateHref, groupRejected, reasonNote, toCandidateRow } from "@/lib/candidate-view";
import { formatInt } from "@/lib/format";
import { CandidateTable } from "@/components/candidate-table";
import { RadarNav } from "@/components/radar-nav";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { T, TOption } from "@/components/t";

export const metadata: Metadata = { title: "Radar candidates" };
export const dynamic = "force-dynamic";

const SORT_LABEL: Record<(typeof CANDIDATE_SORT_KEYS)[number], string> = {
  priority: "Priority (processing order)",
  updated: "Recently updated",
  discovered: "First discovered",
};

export default async function CandidatesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = parseCandidateQuery(await searchParams);
  const demo = getConfig().mode !== "live";
  const filtered = Boolean(q.status || q.source || q.token);

  let load: { rows: ReturnType<typeof toCandidateRow>[]; total: number; sourceIds: string[] } | { error: string };
  try {
    const [wallets, discovery] = await Promise.all([getRepository(), getDiscoveryRepository()]);
    // Per-row wallet reads are acceptable: a page has at most `pageSize` (default 25) rows.
    const [data, sources] = await Promise.all([discovery.listCandidates(q), discovery.listSources()]);
    const rows = await Promise.all(data.items.map(async (c) => toCandidateRow(c, await wallets.getWallet(c.walletId))));
    load = { rows, total: data.total, sourceIds: sources.map((s) => s.id).sort() };
  } catch (e) {
    console.error("candidates page failed", e instanceof Error ? e.message : "unknown");
    load = { error: "Candidates could not be loaded. Check the server configuration and try again." };
  }

  const href = (patch: { page?: number }) => candidateHref("/radar/candidates", q, patch);
  const totalPages = "error" in load ? 1 : Math.max(1, Math.ceil(load.total / q.pageSize));

  return (
    <>
      <RadarNav active="candidates" />
      <PageHeader
        title={<T s={"Radar candidates"} />}
        subtitle={<T s={"Every discovered wallet with the reason it was found and the source that found it. Requeue, reject, archive, restore or watch a candidate; every manual move is written to its status history."} />}
        actions={<><Link href="/radar" className="btn"><T s={"← Radar"} /></Link>{demo ? <Badge tone="bad" title="Demo data, not chain data"><T s={"Synthetic demo"} /></Badge> : null}</>}
      />
      <div className="mb-4 space-y-3">
        <Notice tone="warn" title={<T s={"A candidate is a lead, not a recommendation"} />}>
          Priority is a processing order only. <strong><T s={"Qualified"} /></strong> means a preliminary screen was passed — it is not a score (scoring is M5).
        </Notice>
        {demo ? <Notice tone="info" title={<T s={"Synthetic demo"} />}><T s={"Demo mode: everything below is synthetic data, not real chain data."} /></Notice> : null}
      </div>

      <form method="get" className="card card-pad mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,1fr)_auto] lg:items-end" role="search" aria-label="Filter candidates">
        <div>
          <label className="label" htmlFor="c-status"><T s={"Status"} /></label>
          <select id="c-status" name="status" defaultValue={q.status ?? ""} className="input">
            <TOption value="" s={"All"} />
            {CANDIDATE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="c-source"><T s={"Source"} /></label>
          <input id="c-source" name="source" list="c-sources" defaultValue={q.source ?? ""} placeholder="e.g. early-buyers" className="input" />
          <datalist id="c-sources">{"sourceIds" in load ? load.sourceIds.map((id) => <option key={id} value={id} />) : null}</datalist>
        </div>
        <div>
          <label className="label" htmlFor="c-sort"><T s={"Sort"} /></label>
          <select id="c-sort" name="sort" defaultValue={q.sort} className="input">
            {CANDIDATE_SORT_KEYS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn btn-primary" type="submit"><T s={"Apply"} /></button>
          <Link href="/radar/candidates" className="btn"><T s={"Reset"} /></Link>
        </div>
      </form>

      {"error" in load ? (
        <Notice tone="bad" title={<T s={"Could not load candidates"} />}>{load.error}</Notice>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">{formatInt(load.total)} candidate{load.total === 1 ? "" : "s"}{filtered ? " match the filters" : ""} · page {q.page} of {totalPages}</p>
          {q.status === "rejected" && load.rows.length > 0 ? (
            <div className="space-y-5">
              {groupRejected(load.rows).map((g) => (
                <section key={g.code} aria-label={`Rejected: ${g.code}`}>
                  <h2 className="mb-1 flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <Badge tone="warn">{g.code}</Badge>
                    <span className="font-normal text-muted">{g.rows.length} on this page</span>
                    {g.separate ? <Badge tone="info" title="Shown separately (D5)"><T s={"retry exhausted — one-click requeue"} /></Badge> : null}
                  </h2>
                  {reasonNote(g.code === "unspecified" ? null : g.code) ? <p className="mb-2 text-xs text-muted">{reasonNote(g.code)}</p> : null}
                  <CandidateTable rows={g.rows} empty={candidateEmptyView(filtered)} />
                </section>
              ))}
            </div>
          ) : (
            <CandidateTable rows={load.rows} empty={candidateEmptyView(filtered)} />
          )}
          {totalPages > 1 ? (
            <nav className="mt-3 flex items-center justify-between text-sm" aria-label="Pagination">
              {q.page > 1 ? <Link className="btn" href={href({ page: q.page - 1 })}><T s={"← Previous"} /></Link> : <span />}
              {q.page < totalPages ? <Link className="btn" href={href({ page: q.page + 1 })}><T s={"Next →"} /></Link> : <span />}
            </nav>
          ) : null}
        </>
      )}
    </>
  );
}
