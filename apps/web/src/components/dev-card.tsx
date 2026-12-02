import Link from "next/link";
import { DEV_BASIS_TEXT, shortAddress, type TokenIdentity } from "@smia/shared";
import { followWalletAction } from "@/app/radar-actions";
import type { DevView } from "@/lib/dev-intel";
import { formatDateTime } from "@/lib/format";
import { CopyButton } from "./copy-button";
import { TokenLabel } from "./token-label";
import { Badge } from "./ui";
import { TradeTimeline } from "./viz/trade-timeline";
import { T } from "@/components/t";

/** The token's likely creator, kept apart from the buyers. */
export function DevCard({ dev, tokens }: { dev: DevView; tokens: ReadonlyMap<string, TokenIdentity> }) {
  const sum = (side: "buy" | "sell", pick: "quote" | "token") => dev.trades.filter((t) => t.side === side && (pick === "token" || t.quoteKind === "SOL")).reduce((n, t) => n + (pick === "token" ? t.tokenAmount : t.quoteAmount), 0);
  const bought = sum("buy", "token"), sold = sum("sell", "token");
  const soldShare = bought > 0 ? Math.min(100, (sold / bought) * 100) : null;
  const name = dev.label ?? shortAddress(dev.record.address, 6, 6);
  return (
    <section className="card card-pad space-y-3 border-2 border-warn/60" aria-labelledby="dev-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dev-h" className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          <Badge tone="warn">★ DEV</Badge> Likely creator of this token
          <Link href={`/wallets/${dev.walletId}`} className="font-mono underline">{name}</Link> <CopyButton value={dev.record.address} />
        </h2>
        {dev.followed ? <Badge tone="good"><T s={"followed: its buys and sells show on the front page"} /></Badge> : (
          <form action={followWalletAction}><input type="hidden" name="id" value={dev.walletId} /><button className="btn btn-primary" type="submit"><T s={"Follow this dev"} /></button></form>
        )}
      </div>
      <p className="text-xs text-muted">Inference: it {DEV_BASIS_TEXT[dev.record.basis]} on {formatDateTime(dev.record.createdAt)}. A launch service can pay on someone else&apos;s behalf.</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div><div className="label"><T s={"Dev bought"} /></div><div className="font-semibold tabular-nums text-good">{sum("buy", "quote").toFixed(2)} SOL</div></div>
        <div><div className="label"><T s={"Dev sold"} /></div><div className="font-semibold tabular-nums text-bad">{sum("sell", "quote").toFixed(2)} SOL</div></div>
        <div><div className="label"><T s={"Direct money with buyers"} /></div><div className="font-semibold tabular-nums">{new Set(dev.insiders.map((i) => i.address)).size}</div></div>
        <div><div className="label"><T s={"Other tokens by this dev"} /></div><div className="font-semibold tabular-nums">{dev.otherTokens.length}</div></div>
      </div>
      {soldShare !== null ? (
        <div>
          <div className="h-3 overflow-hidden rounded-full bg-good/30" role="img" aria-label={`Dev sold ${Math.round(soldShare)}% of what it was seen buying`}><div className="h-full bg-bad" style={{ width: `${soldShare}%` }} /></div>
          <p className="mt-1 text-xs">Sold <b>{Math.round(soldShare)}%</b> of the amount it was seen buying <span className="text-muted"><T s={"(loaded trades only; tokens received at creation without a swap are not counted)"} /></span></p>
        </div>
      ) : null}
      {dev.trades.length ? <TradeTimeline title="Creator's trades of this token" points={dev.trades.map((t) => ({ at: t.blockTime, side: t.side, sol: t.quoteKind === "SOL" ? t.quoteAmount : null, label: name, dev: true }))} />
        : <p className="text-sm text-muted">{dev.analyzed ? <T s={"No swap of this token by the dev was found in the loaded history."} /> : <T s={"The dev's history has not been read yet. Press “Update / continue analysis”."} />}</p>}
      {dev.insiders.length ? (
        <div>
          <h3 className="text-sm font-semibold text-warn"><T s={"Possible insiders: early buyers with direct money to or from the dev"} /></h3>
          <ul className="mt-1 divide-y divide-line text-sm">
            {dev.insiders.map((i) => (
              <li key={`${i.address}:${i.direction}`} className="flex flex-wrap gap-x-2 py-1">
                <span>Dev {i.direction === "sent" ? "→ sent to" : "← received from"}</span>
                <Link className="font-mono underline" href={`/search?q=${i.address}`}>{shortAddress(i.address, 5, 5)}</Link>
                {i.totalSol ? <b className="tabular-nums">{i.totalSol.toFixed(2)} SOL</b> : null}
                <span className="text-muted">{formatDateTime(i.firstAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {dev.otherTokens.length ? (
        <div className="text-sm">
          <h3 className="font-semibold"><T s={"Also created"} /></h3>
          <ul className="mt-1 flex flex-wrap gap-3">{dev.otherTokens.slice(0, 12).map((t) => <li key={t.mint} className="flex items-center gap-1"><TokenLabel mint={t.mint} tokens={tokens} compact /><span className="text-xs text-muted">{formatDateTime(t.createdAt)}</span></li>)}</ul>
        </div>
      ) : null}
    </section>
  );
}
