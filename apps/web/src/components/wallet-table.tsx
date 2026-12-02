import Link from "next/link";
import { shortAddress, type WalletPage, type WalletQuery, type WalletRecord, type WalletSortKey } from "@smia/shared";
import { formatDate, formatPct, timeAgo } from "@/lib/format";
import { Badge, EmptyState } from "./ui";
import { T } from "@/components/t";

export function buildHref(base: string, q: WalletQuery, patch: Partial<WalletQuery>) {
  const merged = { ...q, ...patch } as Record<string, unknown>;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === "" || v === false) continue;
    sp.set(k, v === true ? "1" : String(v));
  }
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}

function StatusBadge({ w }: { w: WalletRecord }) {
  if (w.status === "active") return <Badge tone="good"><T s={"active"} /></Badge>;
  return <Badge tone={w.status === "excluded" ? "bad" : "warn"}>{w.status}</Badge>;
}

function SortTh({ label, k, q, base, align }: { label: string; k: WalletSortKey; q: WalletQuery; base: string; align?: "right" }) {
  const current = (q.sort ?? "last_seen") === k;
  const dir = current ? q.dir ?? "desc" : "desc";
  const next = current && dir === "desc" ? "asc" : "desc";
  return (
    <th scope="col" className={`th ${align === "right" ? "text-right" : ""}`} aria-sort={current ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <Link href={buildHref(base, q, { sort: k, dir: next, page: 1 })} className="hover:text-fg">
        {label}
        {current ? (dir === "asc" ? " ↑" : " ↓") : ""}
      </Link>
    </th>
  );
}

export function WalletTable({ data, q, base = "/wallets" }: { data: WalletPage; q: WalletQuery; base?: string }) {
  if (data.items.length === 0) {
    return (
      <EmptyState title={<T s={"No wallets match"} />}><T s={"Adjust the filters, or add a wallet above. Archived and excluded wallets are hidden unless you choose that status."} /></EmptyState>
    );
  }
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="border-b border-line bg-raised/50">
            <tr>
              <th scope="col" className="th w-8"><span className="sr-only"><T s={"Select"} /></span></th>
              <SortTh label="Wallet" k="address" q={q} base={base} />
              <th scope="col" className="th"><T s={"Chain"} /></th>
              <th scope="col" className="th"><T s={"Status"} /></th>
              <SortTh label="Score" k="score" q={q} base={base} align="right" />
              <SortTh label="Confidence" k="confidence" q={q} base={base} align="right" />
              <SortTh label="Risk" k="risk" q={q} base={base} align="right" />
              <th scope="col" className="th"><T s={"Tags"} /></th>
              <SortTh label="Sources" k="discoveries" q={q} base={base} align="right" />
              <SortTh label="Last seen" k="last_seen" q={q} base={base} />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.items.map((w) => (
              <tr key={w.id} className="hover:bg-raised/40">
                <td className="td">
                  <input type="checkbox" name="ids" value={w.id} aria-label={`Select wallet ${w.address}`} />
                </td>
                <td className="td">
                  <Link href={`/wallets/${w.id}`} className="font-mono text-accent hover:underline" title={w.address}>
                    {shortAddress(w.address, 5, 5)}
                  </Link>
                  {w.displayLabel ? <div className="text-xs text-muted">{w.displayLabel}</div> : null}
                  <div className="mt-0.5 flex gap-1">
                    {w.isWatchlisted ? <Badge tone="info"><T s={"watching"} /></Badge> : null}
                    {w.isMonitored ? <Badge tone="accent"><T s={"monitored"} /></Badge> : null}
                    {w.isSynthetic ? <Badge tone="bad" title="Demo data, not a real wallet"><T s={"synthetic"} /></Badge> : null}
                  </div>
                </td>
                <td className="td text-muted">{w.chain}</td>
                <td className="td"><StatusBadge w={w} /></td>
                <td className="td text-right tabular-nums">{w.latestScore ? Math.round(w.latestScore.score) : <span className="text-muted">—</span>}</td>
                <td className="td text-right tabular-nums">{w.latestScore ? formatPct(w.latestScore.confidence) : <span className="text-muted">—</span>}</td>
                <td className="td text-right tabular-nums">{w.latestScore ? Math.round(w.latestScore.risk) : <span className="text-muted">—</span>}</td>
                <td className="td">
                  <div className="flex max-w-[200px] flex-wrap gap-1">
                    {w.tags.slice(0, 3).map((t) => <Badge key={t.tag} tone={t.origin === "auto" ? "neutral" : "accent"}>{t.tag}</Badge>)}
                    {w.tags.length > 3 ? <span className="text-xs text-muted">+{w.tags.length - 3}</span> : null}
                  </div>
                </td>
                <td className="td text-right tabular-nums">{w.discoveryCount}</td>
                <td className="td whitespace-nowrap text-muted" title={formatDate(w.lastSeenAt)}>{timeAgo(w.lastSeenAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination data={data} q={q} base={base} />
    </div>
  );
}

function Pagination({ data, q, base }: { data: WalletPage; q: WalletQuery; base: string }) {
  const from = (data.page - 1) * data.pageSize + 1;
  const to = Math.min(data.total, data.page * data.pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5 text-sm">
      <span className="text-muted" aria-live="polite">
        {from}–{to} of {data.total}
      </span>
      <div className="flex items-center gap-2">
        {data.page > 1 ? <Link className="btn" href={buildHref(base, q, { page: data.page - 1 })}><T s={"← Prev"} /></Link> : <span className="btn opacity-40" aria-disabled><T s={"← Prev"} /></span>}
        <span className="tabular-nums text-muted">Page {data.page} / {data.pageCount}</span>
        {data.page < data.pageCount ? <Link className="btn" href={buildHref(base, q, { page: data.page + 1 })}><T s={"Next →"} /></Link> : <span className="btn opacity-40" aria-disabled><T s={"Next →"} /></span>}
      </div>
    </div>
  );
}
