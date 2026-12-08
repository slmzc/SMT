import type { Metadata } from "next";
import Link from "next/link";
import { ENTITY_KIND_LABEL, groupByEntity, resolveLabels, shortAddress, type LabelCategory } from "@smia/shared";
import { loadLabelContext } from "@/lib/entity-labels";
import { formatDate, formatDateTime, formatInt, formatPct } from "@/lib/format";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { LabelImportForm } from "@/components/label-import-form";
import { LabelStatusForm } from "@/components/label-status-form";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Entity labels" };
export const dynamic = "force-dynamic";

const CATEGORY_LABEL: Record<string, string> = { ...ENTITY_KIND_LABEL, individual: "Individual", fund: "Fund", market_maker: "Market maker", team: "Team", other: "Other" };
const catLabel = (c: LabelCategory) => CATEGORY_LABEL[c] ?? c;
const RANK_LABEL: Record<string, string> = { builtin: "built-in", registry: "registry", manual: "manual", import: "import", external: "external" };

export default async function LabelsPage() {
  let ctx: Awaited<ReturnType<typeof loadLabelContext>>;
  try {
    ctx = await loadLabelContext();
  } catch {
    return (
      <>
        <PageHeader title={<T s={"Entity labels"} />} />
        <Notice tone="warn" title={<T s={"Labels are not available"} />}><T s={"Run migration 0023 on the database (or use demo mode), then reload. The rest of SMIA is not affected."} /></Notice>
      </>
    );
  }
  const { all, baseline } = ctx;
  const active = all.filter((l) => l.status === "active");
  const resolved = resolveLabels(baseline, all);
  const conflicts = [...resolved.values()].filter((r) => r.conflict);
  const groups = groupByEntity(resolved);
  const sources = new Set(all.map((l) => l.source));
  const history = await ctx.repo.listLabelHistory({ limit: 15 });
  const shown = all.slice(0, 200);

  return (
    <>
      <PageHeader
        title={<T s={"Entity labels"} />}
        subtitle={<>Labels from manual entry, your own CSV/JSON files or optional external sources, each with source, date, confidence, evidence and licence note. <Link href="/relationships" className="underline"><T s={"Back to the Relationship Explorer"} /></Link>.</>}
        actions={
          <div className="flex gap-2">
            {/* eslint-disable @next/next/no-html-link-for-pages -- these download files from an API route, not a page; next/link's client-side routing doesn't apply */}
            <a className="btn" href="/api/labels/export?format=csv"><T s={"Export CSV"} /></a>
            <a className="btn" href="/api/labels/export?format=json"><T s={"Export JSON"} /></a>
            <a className="btn" href="/api/labels/export?format=csv&all=1"><T s={"+ retracted"} /></a>
            {/* eslint-enable @next/next/no-html-link-for-pages */}
          </div>
        }
      />
      <div className="mb-4">
        <Notice tone="warn" title={<T s={"A label is a claim, not a verified fact"} />}><T s={"Sources can be wrong or disagree. A weaker source never overwrites a stronger one: built-in and registry entities stay in effect, then manual labels, imports and external sources, then confidence. Only confident infrastructure labels (exchange, bridge, router, pool, treasury, faucet, program) for addresses the registry does not know are used to suppress addresses from discovery and clusters. Individuals, funds and teams are display-only."} /></Notice>
      </div>

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={<T s={"Active labels"} />} value={formatInt(active.length)} hint={`${formatInt(all.length - active.length)} retracted`} />
        <Stat label={<T s={"Sources"} />} value={formatInt(sources.size)} hint={<T s={"import / manual / external"} />} />
        <Stat label={<T s={"Conflicts"} />} value={formatInt(conflicts.length)} hint={<T s={"addresses where sources disagree"} />} />
        <Stat label={<T s={"Linked entities"} />} value={formatInt(groups.length)} hint={<T s={"several addresses, one claimed entity"} />} />
      </section>

      <section className="card card-pad mt-3" aria-labelledby="imp-h">
        <h2 id="imp-h" className="text-sm font-semibold"><T s={"Import labels (CSV / JSON)"} /></h2>
        <p className="mb-3 mt-0.5 text-xs text-muted"><T s={"Addresses are validated with the chain; a chain is never guessed from the address. Invalid rows are listed and skipped, duplicates are rejected, a retracted label is never re-activated by an import. Nothing needs a provider or network."} /></p>
        <LabelImportForm />
      </section>

      <section className="card card-pad mt-3" aria-labelledby="conf-h">
        <h2 id="conf-h" className="text-sm font-semibold"><T s={"Conflicts"} /></h2>
        {conflicts.length === 0 ? (
          <p className="mt-1 text-xs text-muted"><T s={"No address has disagreeing labels."} /></p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {conflicts.slice(0, 50).map((r) => (
              <li key={`${r.chain}|${r.address}`} className="rounded-lg border border-line px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Link className="font-mono text-xs text-accent hover:underline" href={`/search?q=${r.address}`} title={r.address}>{shortAddress(r.address, 6, 6)}</Link>
                  <Badge tone="warn">in effect: {r.effective.label}</Badge>
                  <span className="text-xs text-muted">{RANK_LABEL[r.effective.rankName]} · {r.effective.source} · {formatPct(r.effective.confidence)}</span>
                  {r.contested ? <Badge tone="bad" title="Same rank, different infrastructure category: no label is applied until a person retracts one."><T s={"contested — not applied"} /></Badge> : null}
                </div>
                <ul className="mt-1 list-disc pl-5 text-xs text-muted">
                  {r.alternatives.map((a, i) => <li key={i}>{a.label} ({catLabel(a.category)}) — {RANK_LABEL[a.rankName]} · {a.source} · {formatPct(a.confidence)}{a.observedAt ? ` · ${formatDate(a.observedAt)}` : ""}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card card-pad mt-3" aria-labelledby="lab-h">
        <h2 id="lab-h" className="text-sm font-semibold"><T s={"All labels"} /></h2>
        {shown.length === 0 ? (
          <EmptyState title={<T s={"No labels yet"} />}><T s={"Import a CSV or JSON file above. Built-in protocol programs are listed in the registry on the Relationship Explorer."} /></EmptyState>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="py-1 pr-3"><T s={"Address"} /></th><th className="pr-3"><T s={"Label"} /></th><th className="pr-3"><T s={"Source"} /></th><th className="pr-3"><T s={"Confidence"} /></th><th className="pr-3"><T s={"Observed"} /></th><th className="pr-3"><T s={"Evidence / licence"} /></th><th><T s={"Status"} /></th></tr></thead>
              <tbody>
                {shown.map((l) => (
                  <tr key={`${l.chain}|${l.address}|${l.source}|${l.sourceId}`} className="border-t border-line align-top">
                    <td className="py-1.5 pr-3"><Link className="font-mono text-xs text-accent hover:underline" href={`/search?q=${l.address}`} title={`${l.chain}: ${l.address}`}>{shortAddress(l.address, 5, 5)}</Link><div className="text-[11px] text-muted">{l.chain}</div></td>
                    <td className="pr-3"><div>{l.label}</div><div className="mt-0.5 flex flex-wrap gap-1"><Badge>{catLabel(l.category)}</Badge>{l.entityName ? <Badge title="Entity claimed by the source">{l.entityName}</Badge> : null}</div>{l.aliases.length ? <div className="text-[11px] text-muted">aka {l.aliases.join(", ")}</div> : null}</td>
                    <td className="pr-3 text-xs"><div>{l.source}</div><div className="text-muted">{RANK_LABEL[l.sourceClass]}{l.sourceId ? ` · ${l.sourceId}` : ""}</div></td>
                    <td className="pr-3 tabular-nums">{formatPct(l.confidence)}</td>
                    <td className="pr-3 text-xs">{l.observedAt ? formatDate(l.observedAt) : <span className="text-muted"><T s={"not stated"} /></span>}<div className="text-muted">saved {formatDate(l.updatedAt)}</div></td>
                    <td className="pr-3 text-xs">{l.evidence ?? <span className="text-muted"><T s={"no evidence given"} /></span>}{l.licenseNote ? <div className="text-muted">licence: {l.licenseNote}</div> : null}</td>
                    <td className="text-xs"><Badge tone={l.status === "active" ? "good" : "neutral"}>{l.status}</Badge><LabelStatusForm label={l} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {all.length > shown.length ? <p className="mt-2 text-xs text-muted">Showing the {shown.length} most recent of {formatInt(all.length)}. The export has all of them.</p> : null}
          </div>
        )}
      </section>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <section className="card card-pad" aria-labelledby="grp-h">
          <h2 id="grp-h" className="text-sm font-semibold"><T s={"Entity-linked addresses"} /></h2>
          <p className="mb-2 mt-0.5 text-xs text-muted"><T s={"Addresses that a source linked to the same entity. This is a label claim, not evidence that one person controls them."} /></p>
          {groups.length === 0 ? <p className="text-xs text-muted"><T s={"None."} /></p> : (
            <ul className="space-y-1 text-sm">{groups.slice(0, 30).map((g) => <li key={`${g.chain}|${g.entityName}`}>{g.entityName} <span className="text-xs text-muted">· {g.addresses.length} addresses on {g.chain}</span></li>)}</ul>
          )}
        </section>
        <section className="card card-pad" aria-labelledby="his-h">
          <h2 id="his-h" className="text-sm font-semibold"><T s={"Recent changes (append-only)"} /></h2>
          {history.length === 0 ? <p className="mt-1 text-xs text-muted"><T s={"No changes yet."} /></p> : (
            <ul className="mt-2 space-y-1 text-xs">
              {history.map((h, i) => <li key={i}><Badge>{h.action}</Badge> <Link className="font-mono text-accent hover:underline" href={`/search?q=${h.address}`}>{shortAddress(h.address, 4, 4)}</Link> · {h.source} · {h.actor} · {formatDateTime(h.at)}{h.note ? <span className="text-muted"> — {h.note}</span> : null}</li>)}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
