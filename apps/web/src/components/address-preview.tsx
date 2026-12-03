import type { TokenIdentity } from "@smia/shared";
import { GRADE_TEXT } from "@smia/shared";
import type { AddressPreview } from "@/lib/address-preview";
import { formatAmount, formatDateTime, formatSigned, formatSupply } from "@/lib/format";
import { TokenLabel } from "./token-label";
import { Badge } from "./ui";
import { T } from "@/components/t";

const usd = (n: number | null) => (n === null ? "—" : `$${n >= 1 ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n) : n.toPrecision(3)}`);

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2">
      <div className="text-[11px] font-semibold uppercase text-muted">{label}</div>
      <div className="font-semibold tabular-nums">{value}</div>
    </div>
  );
}

export function PreviewCard({ preview, tokens }: { preview: AddressPreview; tokens: ReadonlyMap<string, TokenIdentity> }) {
  if (preview.kind === "unknown") {
    return <div className="space-y-1 text-sm"><p><T s={"No live details are available for this address."} /></p>{preview.notes.map((n) => <p key={n} className="text-muted">{n}</p>)}</div>;
  }
  if (preview.kind === "token") {
    const total = (preview.buys24h ?? 0) + (preview.sells24h ?? 0);
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info"><T s={"token"} /></Badge>
          {preview.demo ? <Badge tone="bad"><T s={"synthetic"} /></Badge> : null}
          <span className="font-semibold">{preview.symbol ?? preview.name ?? "Unnamed token"}</span>
          {preview.name && preview.symbol ? <span className="text-sm text-muted">{preview.name}</span> : null}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Fact label="Total supply" value={preview.totalSupply === null ? "—" : formatSupply(preview.totalSupply)} />
          <Fact label="Price" value={usd(preview.priceUsd)} />
          <Fact label="Market cap" value={usd(preview.marketCapUsd)} />
          <Fact label="Liquidity" value={usd(preview.liquidityUsd)} />
          <Fact label="24h volume" value={usd(preview.volume24hUsd)} />
        </div>
        {total > 0 ? (
          <div>
            <div className="flex h-2 overflow-hidden rounded-full bg-raised" aria-hidden>
              <div className="bg-good" style={{ width: `${((preview.buys24h ?? 0) / total) * 100}%` }} />
              <div className="bg-bad" style={{ width: `${((preview.sells24h ?? 0) / total) * 100}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted">24h: {preview.buys24h} buys · {preview.sells24h} sells</p>
          </div>
        ) : null}
        <p className="text-xs text-muted">
          {preview.dex ? `Largest market found: ${preview.dex}. ` : "No market was found for this token. "}
          {preview.pairCreatedAt ? `Market opened ${formatDateTime(preview.pairCreatedAt)}. ` : ""}
          Figures come from third parties; the name is not verified.
        </p>
      </div>
    );
  }
  const r = preview.record;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info"><T s={"wallet"} /></Badge>
        {preview.demo ? <Badge tone="bad"><T s={"synthetic"} /></Badge> : null}
        {r ? <Badge tone={r.grade === "consistent" || r.grade === "repeat" ? "good" : r.grade === "fast-bot" || r.grade === "net-loss" ? "bad" : "neutral"} title={GRADE_TEXT[r.grade].help}>{GRADE_TEXT[r.grade].label}</Badge> : null}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fact label="SOL balance" value={preview.sol === null ? "—" : formatAmount(preview.sol, 3)} />
        <Fact label="Tokens held" value={preview.holdingCount === null ? "—" : String(preview.holdingCount)} />
        <Fact label="Tokens traded (recent)" value={String(preview.tradedTokens)} />
        <Fact label="Large wins / closed" value={r ? `${r.wins} / ${r.closed}` : "—"} />
      </div>
      {preview.holdings.length ? (
        <ul className="flex flex-wrap gap-2">
          {preview.holdings.slice(0, 8).map((h) => (
            <li key={h.mint} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-sm">
              <TokenLabel mint={h.mint} tokens={tokens} compact />
              {h.amount !== null ? <span className="text-xs text-muted">{formatAmount(h.amount, 2)}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {preview.trades.length ? (
        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase text-muted"><T s={"Recent trades"} /></h3>
          <ul className="divide-y divide-line">
            {preview.trades.map((t) => (
              <li key={`${t.signature}-${t.side}-${t.tokenMint}`} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                <Badge tone={t.side === "buy" ? "good" : "warn"}>{t.side}</Badge>
                <TokenLabel mint={t.tokenMint} tokens={tokens} compact />
                <span className="tabular-nums">{formatSigned(t.side === "buy" ? -t.quoteAmount : t.quoteAmount)} {t.quoteKind}</span>
                <span className="text-xs text-muted">{formatDateTime(t.blockTime)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="text-sm text-muted"><T s={"No recent swaps were recognised."} /></p>}
      {preview.notes.map((n) => <p key={n} className="text-sm text-warn">{n}</p>)}
      <p className="text-xs text-muted"><T s={"A quick look at one page of recent swaps, not saved. Add the wallet for a longer history and its connections."} /></p>
    </div>
  );
}
