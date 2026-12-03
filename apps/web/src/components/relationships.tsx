import {
  CAVEATS,
  ENTITY_KIND_LABEL,
  explorerTxUrl,
  explorerUrl,
  isNativeAsset,
  nativeSymbol,
  shortAddress,
  type Chain,
  summarizeEdge,
  type EntityIndex,
  type RelationshipEdge,
  type TokenIdentity,
  type WalletLookup,
} from "@smia/shared";
import Link from "next/link";
import { formatAmount, formatDateTime, formatPct } from "@/lib/format";
import { addCounterpartyAction } from "@/app/wallets/actions";
import { Badge, EvidenceBadge } from "./ui";
import { T } from "@/components/t";

const TYPE_LABEL: Record<RelationshipEdge["type"], string> = {
  transfer: "Transfer",
  funding: "Funding",
  shared_counterparty: "Shared counterparty",
  shared_token: "Shared token",
};

const isSynthSig = (s: string) => s.startsWith("synthetic-");

export function AddressChip({ address, lookup, entities, perspective, chain = "solana" }: { address: string; lookup?: WalletLookup; entities: EntityIndex; perspective?: string; chain?: Chain }) {
  const ent = entities.get(chain, address);
  const short = shortAddress(address, 5, 5);
  if (address === perspective) return <span className="rounded-md bg-accent/10 px-1.5 py-0.5 text-xs font-medium text-accent"><T s={"this wallet"} /></span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {ent ? <Badge tone="warn" title={`Known ${ENTITY_KIND_LABEL[ent.kind]} — treated as shared infrastructure`}>{ent.label}</Badge> : null}
      {lookup ? (
        <Link href={`/wallets/${lookup.id}`} className="text-accent hover:underline" title={address}>
          {lookup.displayLabel ?? <span className="font-mono text-xs">{short}</span>}
        </Link>
      ) : isSynthSig(address) ? (
        <span className="font-mono text-xs" title={address}>{short}</span>
      ) : (
        <a href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer" className="font-mono text-xs hover:text-accent" title={address}>{short} ↗</a>
      )}
    </span>
  );
}

function EvidenceTable({ edge, tokens }: { edge: RelationshipEdge; tokens?: ReadonlyMap<string, TokenIdentity> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-xs">
        <thead>
          <tr className="border-b border-line">
            <th className="th"><T s={"When"} /></th><th className="th"><T s={"Transaction"} /></th><th className="th"><T s={"Asset"} /></th><th className="th text-right"><T s={"Amount"} /></th><th className="th"><T s={"Role"} /></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {edge.evidence.map((e) => (
            <tr key={`${e.signature}|${e.asset}|${e.direction}|${e.note}`}>
              <td className="td whitespace-nowrap text-muted">{formatDateTime(e.blockTime)}</td>
              <td className="td font-mono">
                {isSynthSig(e.signature) ? (
                  <span title="Synthetic demo reference — no explorer link">{shortAddress(e.signature, 10, 4)}</span>
                ) : (
                  <a className="text-accent hover:underline" href={explorerTxUrl(edge.chain, e.signature)} target="_blank" rel="noopener noreferrer">{shortAddress(e.signature, 5, 5)} ↗</a>
                )}
              </td>
              <td className="td font-mono" title={e.asset}>{isNativeAsset(e.asset) ? nativeSymbol(edge.chain) : (tokens?.get(e.asset)?.symbol ?? shortAddress(e.asset, 4, 4))}</td>
              <td className="td text-right tabular-nums">{formatAmount(e.amount)}</td>
              <td className="td text-muted">
                {e.direction === "forward" ? "from → to" : e.direction === "from_leg" ? "first wallet" : "second wallet"}
                {e.note ? <span className="ml-1 font-mono" title={e.note}>via {shortAddress(e.note, 4, 4)}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EdgeList({
  edges, lookup, entities, perspective, canAdd, tokens,
}: {
  tokens?: ReadonlyMap<string, TokenIdentity>;
  edges: RelationshipEdge[];
  lookup: Map<string, WalletLookup>;
  entities: EntityIndex;
  /** When set, the edge is described from this wallet's point of view. */
  perspective?: string;
  canAdd: boolean;
}) {
  return (
    <ul className="space-y-2">
      {edges.map((e) => {
        const key = `${e.from}|${e.to}|${e.type}`;
        const other = perspective ? (e.from === perspective ? e.to : e.from) : null;
        const addable = canAdd && other && !lookup.has(other) && !entities.has(e.chain, other) && !e.isSynthetic;
        return (
          <li key={key} className="rounded-lg border border-line px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
              <Badge tone={e.type === "funding" ? "accent" : "neutral"}>{TYPE_LABEL[e.type]}</Badge>
              <EvidenceBadge kind={e.isSynthetic ? "synthetic" : e.basis === "observed" ? "observed" : "inference"} />
              {e.viaInfrastructure ? <Badge tone="warn" title="An endpoint is a known entity or a detected hub; confidence is cut and this edge can never seed a cluster"><T s={"shared infrastructure"} /></Badge> : null}
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <AddressChip chain={e.chain} address={e.from} lookup={lookup.get(e.from)} entities={entities} perspective={perspective} />
                <span aria-label={e.directed ? "to" : "and"} className="text-muted">{e.directed ? "→" : "↔"}</span>
                <AddressChip chain={e.chain} address={e.to} lookup={lookup.get(e.to)} entities={entities} perspective={perspective} />
              </span>
              <span className="ml-auto text-xs" title="Evidence strength that this relationship exists. It is NOT a measure of common ownership and is separate from any wallet score.">
                Confidence <span className="font-semibold tabular-nums">{formatPct(e.confidence)}</span>
              </span>
            </div>
            <p className="mt-1.5 text-xs text-muted">
              {summarizeEdge(e)} · first {formatDateTime(e.firstSeen)} · last {formatDateTime(e.lastSeen)}
            </p>
            <details className="mt-1.5">
              <summary className="cursor-pointer text-xs text-accent">Evidence ({e.evidenceCount}) & caveat</summary>
              <div className="mt-2 space-y-2">
                <p className="rounded-md bg-warn/10 px-2 py-1.5 text-xs text-fg/85"><span className="font-medium"><T s={"Caveat:"} />{" "}</span>{CAVEATS[e.type]}</p>
                <EvidenceTable edge={e} tokens={tokens} />
                {addable ? (
                  <form action={addCounterpartyAction} className="flex items-center gap-2">
                    <input type="hidden" name="address" value={other!} />
                    <input type="hidden" name="from" value={perspective} />
                    <input type="hidden" name="chain" value={e.chain} />
                    <button className="btn text-xs"><T s={"Add counterparty to wallet database"} /></button>
                    <span className="text-[11px] text-muted"><T s={"Recorded as a discovery with provenance — never as proof of common ownership."} /></span>
                  </form>
                ) : null}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
