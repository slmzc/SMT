import Link from "next/link";
import { shortAddress, type RadarWindow } from "@smia/shared";
import type { loadRadarExtras } from "@/lib/buy-radar";
import { formatAmount, formatDateTime, timeAgo } from "@/lib/format";
import { TokenLabel } from "./token-label";
import { Badge } from "./ui";

export function SellPanel({ data, window }: { data: Awaited<ReturnType<typeof loadRadarExtras>>; window: RadarWindow }) {
  const wallet = (a: string, id = data.walletIdOf(a)) => (id ? <Link className="underline" href={`/wallets/${id}`}>{data.nameOf(a)}</Link> : data.nameOf(a));
  return (
    <section className="card card-pad mb-4 space-y-2" aria-labelledby="sell-h">
      <h2 id="sell-h" className="font-semibold">Selling and moving out (last {window})</h2>
      {data.sells.length === 0 && data.moves.length === 0 ? <p className="text-sm text-muted">No sale or transfer by followed wallets seen.</p> : null}
      <ul className="grid gap-2 lg:grid-cols-2">
        {data.sells.map((s) => (
          <li key={s.mint} className="rounded-lg border-2 border-bad/60 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TokenLabel mint={s.mint} tokens={data.names} />
              <Badge tone="bad">{s.independent} selling</Badge>
            </div>
            <p className="mt-1">
              {s.sellers.slice(0, 8).map((a) => <span key={a} className="mr-2">{wallet(a)}</span>)}
              {s.soldSol > 0 ? <span className="text-muted">· {formatAmount(s.soldSol, 2)} SOL received</span> : null}
            </p>
            <p className="text-xs text-muted">latest {formatDateTime(s.lastSellAt)} ({timeAgo(s.lastSellAt)})</p>
          </li>
        ))}
        {data.moves.map((m) => (
          <li key={`${m.from}${m.mint}${m.at}${m.to}`} className="rounded-lg border-2 border-warn/60 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TokenLabel mint={m.mint} tokens={data.names} />
              <Badge tone="warn">moved, not sold</Badge>
            </div>
            <p className="mt-1">{wallet(m.from, m.walletId)} sent {formatAmount(m.amount, 0)} to <Link className="font-mono underline" href={`/search?q=${m.to}`}>{shortAddress(m.to, 4, 4)}</Link></p>
            <p className="text-xs text-muted">{formatDateTime(m.at)} ({timeAgo(m.at)})</p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">A sale can be part of a position. Transfers without a sale are seen only through the instant push (webhook).</p>
    </section>
  );
}
