import Link from "next/link";
import { PROOF_TEXT, shortAddress, type Operator, type Proof } from "@smia/shared";
import { formatDateTime } from "@/lib/format";
import { CopyButton } from "./copy-button";
import { WatchMainButton } from "./watch-main-button";
import { Badge } from "./ui";
import { T } from "@/components/t";

const TONE: Record<Proof, "good" | "info" | "neutral" | "warn" | "bad"> = { proven: "good", repeated: "info", "one-off": "warn", losing: "bad", none: "neutral" };
const short = (a: string) => shortAddress(a, 5, 5);

/** Main wallets, drawn as: main → each wallet it paid, with the money and the time, and one shared record. */
export function OperatorList({ operators, watched, limit = 12, byGain = false }: { operators: Operator[]; watched: ReadonlySet<string>; limit?: number; byGain?: boolean }) {
  const list = operators.filter((o) => o.funded.length);
  if (byGain) list.sort((a, b) => (b.netSol ?? -Infinity) - (a.netSol ?? -Infinity) || b.tokensWon.length - a.tokensWon.length);
  if (!list.length) return <p className="text-sm text-muted"><T s={"No main wallet found behind these wallets in the loaded transfers. Money that went through an exchange cannot be followed."} /></p>;
  const most = Math.max(...list.flatMap((o) => o.funded.map((f) => f.sol)), 0.001);
  return (
    <div className="space-y-3">
      {list.slice(0, limit).map((o) => (
        <div key={o.main} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="accent">MAIN</Badge>
              <Link href={`/search?q=${o.main}`} className="font-mono font-semibold underline">{short(o.main)}</Link>
              <CopyButton value={o.main} />
              <Badge tone={TONE[o.proof]} title={PROOF_TEXT[o.proof].help}>{PROOF_TEXT[o.proof].label}</Badge>
              <span className="text-xs text-muted">
                {o.tokensWon.length} token(s) won{o.closed ? ` of ${o.closed} closed` : ""}{o.netSol !== null ? ` · net ${o.netSol >= 0 ? "+" : ""}${o.netSol.toFixed(2)} SOL` : ""}
              </span>
            </div>
            <WatchMainButton address={o.main} watched={watched.has(o.main)} />
          </div>
          <ul className="mt-2 space-y-1.5 border-l-2 border-accent/50 pl-3 text-sm">
            {[...o.funded].sort((a, b) => b.sol - a.sol).slice(0, 15).map((f) => (
              <li key={f.address} className="flex flex-wrap items-center gap-x-2">
                <span aria-hidden className="h-1.5 rounded-full bg-accent" style={{ width: `${12 + (f.sol / most) * 68}px` }} />
                <span className="tabular-nums">{f.sol.toFixed(2)} SOL →</span>
                {f.via.map((v) => <span key={v} className="font-mono text-xs text-muted">{short(v)} →</span>)}
                <Link href={`/search?q=${f.address}`} className="font-mono underline">{short(f.address)}</Link>
                <span className="text-xs text-muted">{formatDateTime(f.at)}</span>
              </li>
            ))}
            {o.funded.length > 15 ? <li className="text-xs text-muted">+{o.funded.length - 15} more</li> : null}
          </ul>
        </div>
      ))}
      {list.length > limit ? <p className="text-xs text-muted">{list.length - limit} more not listed.</p> : null}
    </div>
  );
}
