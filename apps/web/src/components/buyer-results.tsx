import { WINNER_RULE, type TokenVerdict } from "@smia/shared";
import type { BuyerView } from "@/lib/token-analysis";
import { Badge } from "./ui";

export const VERDICT: Record<TokenVerdict, { text: string; tone: "good" | "info" | "bad" | "warn" | "neutral"; bar: string }> = {
  winner: { text: "winner", tone: "good", bar: "bg-good" },
  gain: { text: "small gain", tone: "info", bar: "bg-info" },
  loss: { text: "lost", tone: "bad", bar: "bg-bad" },
  holding: { text: "still holding", tone: "warn", bar: "bg-warn" },
  unknown: { text: "not known", tone: "neutral", bar: "bg-muted/40" },
};

export const pct = (v: number | null) => (v === null ? "" : `${v >= 0 ? "+" : ""}${Math.round(v)}%`);

export function BuyerSummary({ views }: { views: BuyerView[] }) {
  const counts = (Object.keys(VERDICT) as TokenVerdict[]).map((v) => ({ v, n: views.filter((x) => (x.here?.verdict ?? "unknown") === v).length }));
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded-full bg-raised" aria-hidden>
        {counts.map(({ v, n }) => (n ? <div key={v} className={VERDICT[v].bar} style={{ width: `${(n / views.length) * 100}%` }} /> : null))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-2 text-sm">
        {counts.map(({ v, n }) => <li key={v}><Badge tone={VERDICT[v].tone}>{n} {VERDICT[v].text}</Badge></li>)}
      </ul>
      <p className="mt-2 text-xs text-muted">
        “Winner” = sold for at least {WINNER_RULE.minRoiPct}% more than paid, gaining at least {WINNER_RULE.minSol} SOL (or ${WINNER_RULE.minUsd}). Calculated from the trades that could be loaded; fees are not included. It describes the past only.
      </p>
    </div>
  );
}
