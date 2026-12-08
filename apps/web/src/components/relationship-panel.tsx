import Link from "next/link";
import {
  ENTITY_KIND_LABEL,
  isEvmChain,
  nativeSymbol,
  shortAddress,
  type EntityIndex,
  type TokenIdentity,
  type RelationshipEdge,
  type TraceRunRecord,
  type WalletDetail,
  type WalletLookup,
} from "@smia/shared";
import { formatDateTime } from "@/lib/format";
import { Badge, EmptyState, Notice } from "./ui";
import { AddressChip, EdgeList } from "./relationships";
import { TraceForm } from "./trace-form";
import { FlowSection } from "./flow-section";
import { T } from "@/components/t";

type FundingStat = { wallet: string; funder: string; funderLabel: string | null; funderKind: keyof typeof ENTITY_KIND_LABEL | null; signature: string; blockTime: string; amountSol: number; isFirstEver: boolean; note: string };
type CovStat = { address: string; fetched: boolean; historyComplete: boolean; error?: string };

export function RelationshipPanel({
  wallet, edges, lookup, entities, runs, disabledReason, dailyUsed, dailyCap, tokens,
}: {
  tokens: ReadonlyMap<string, TokenIdentity>;
  wallet: WalletDetail;
  edges: RelationshipEdge[];
  lookup: Map<string, WalletLookup>;
  entities: EntityIndex;
  runs: TraceRunRecord[];
  disabledReason: string | null;
  dailyUsed: number;
  dailyCap: number;
}) {
  const last = runs[0];
  const funding = ((last?.stats.funding as FundingStat[] | undefined) ?? []).find((f) => f.wallet === wallet.address);
  const cov = (last?.stats.coverage as CovStat[] | undefined) ?? [];
  const synthetic = edges.length > 0 && edges.every((e) => e.isSynthetic);

  return (
    <section className="card card-pad lg:col-span-3" aria-labelledby="rel-h">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 id="rel-h" className="text-sm font-semibold"><T s={"Who is this wallet connected to?"} /></h2>
          <p className="mt-0.5 text-xs text-muted">
            Bounded tracing of transfers, first funding and shared counterparties. Every relationship lists the transactions behind it.
            {last ? ` Last trace ${formatDateTime(last.finishedAt)}.` : ""}
          </p>
        </div>
        <TraceForm walletId={wallet.id} disabledReason={disabledReason} dailyUsed={dailyUsed} dailyCap={dailyCap} />
      </div>

      <div className="mb-3 space-y-2">
        <Notice tone="warn" title={<T s={"A transfer is not proof of common ownership"} />}><T s={"Funding and shared counterparties also occur between unrelated wallets. Confidence measures evidence strength for the relationship, never ownership."} /></Notice>
        {synthetic ? <Notice tone="bad" title={<T s={"These relationships are SYNTHETIC demo data"} />}><T s={"Generated for evaluating the interface; the transaction references are not real."} /></Notice> : null}
        {last && last.status !== "complete" ? (
          <Notice tone={last.status === "failed" ? "bad" : "warn"} title={last.status === "failed" ? "The last trace failed" : "The last trace is PARTIAL — results may be missing older or wider activity"}>
            <ul className="list-disc pl-4">
              {[...last.partialReasons, ...last.errors].map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          </Notice>
        ) : null}
      </div>

      {isEvmChain(wallet.chain) ? <p className="mb-3 text-xs text-muted"><T s={"EVM tracing follows the coin and listed stablecoins between ordinary accounts. Contracts and other tokens are left out."} /></p> : null}
          {funding ? (
            <div className="mb-3 rounded-lg border border-line px-3 py-2.5 text-sm" data-testid="funding-finding">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{funding.isFirstEver ? <T s={"First funding source"} /> : <T s={"Earliest observed funding"} />}</span>
                <Badge tone={funding.isFirstEver ? "good" : "warn"}>{funding.isFirstEver ? "history complete" : "history incomplete"}</Badge>
                <AddressChip chain={wallet.chain} address={funding.funder} lookup={lookup.get(funding.funder)} entities={entities} />
                <span className="text-muted">{funding.amountSol.toFixed(isEvmChain(wallet.chain) ? 5 : 3)} {nativeSymbol(wallet.chain)} · {formatDateTime(funding.blockTime)}</span>
              </div>
              <p className="mt-1 text-xs text-muted">{funding.note}</p>
            </div>
          ) : null}

          {edges.length === 0 ? (
            <EmptyState title={<T s={"No relationships stored yet"} />}>
              {last ? <T s={"The last trace found no transfers above the thresholds (dust and one-off tiny transfers are ignored)."} /> : <T s={"Run “Trace relationships” to look for funding sources and counterparties. Nothing is inferred before then."} />}
            </EmptyState>
          ) : (
            <>
              <FlowSection edges={edges} focus={wallet.address} focusLabel={wallet.displayLabel ?? "This wallet"} entities={entities} lookup={lookup} />
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium text-accent">Show the detailed list and transaction evidence ({edges.length})</summary>
                <div className="mt-2"><EdgeList edges={edges} lookup={lookup} entities={entities} tokens={tokens} perspective={wallet.address} canAdd={disabledReason === null} /></div>
              </details>
            </>
          )}

          {cov.length > 0 ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-muted">Trace coverage ({cov.filter((c) => c.fetched).length}/{cov.length} wallets fetched) & audit log</summary>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {cov.map((c) => (
                  <li key={c.address} className="flex flex-wrap gap-2">
                    <Link className="font-mono text-accent hover:underline" href={`/search?q=${c.address}`}>{shortAddress(c.address, 5, 5)}</Link>
                    <Badge tone={!c.fetched ? "bad" : c.historyComplete ? "good" : "warn"}>{!c.fetched ? "failed" : c.historyComplete ? "complete history" : "partial history"}</Badge>
                    {c.error ? <span>{c.error}</span> : null}
                  </li>
                ))}
              </ul>
              <RunLog runs={runs} />
            </details>
          ) : runs.length > 0 ? <RunLog runs={runs} /> : null}
    </section>
  );
}

export function RunLog({ runs }: { runs: TraceRunRecord[] }) {
  if (runs.length === 0) return <p className="text-sm text-muted"><T s={"No trace runs yet."} /></p>;
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full min-w-[520px] text-xs">
        <thead><tr className="border-b border-line"><th className="th"><T s={"Finished"} /></th><th className="th"><T s={"Status"} /></th><th className="th"><T s={"Hops"} /></th><th className="th text-right"><T s={"Wallets"} /></th><th className="th text-right"><T s={"API calls"} /></th><th className="th text-right"><T s={"Edges"} /></th><th className="th">By</th></tr></thead>
        <tbody className="divide-y divide-line">
          {runs.map((r) => (
            <tr key={r.id}>
              <td className="td whitespace-nowrap text-muted">{formatDateTime(r.finishedAt)}</td>
              <td className="td"><Badge tone={r.status === "complete" ? "good" : r.status === "partial" ? "warn" : "bad"}>{r.status}</Badge></td>
              <td className="td">{String(r.limits.maxHops ?? "—")}</td>
              <td className="td text-right tabular-nums">{String(r.stats.walletsExpanded ?? "—")}</td>
              <td className="td text-right tabular-nums">{String(r.stats.apiCalls ?? "—")}</td>
              <td className="td text-right tabular-nums">{String(r.stats.edges ?? "—")}</td>
              <td className="td text-muted">{r.actor}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
