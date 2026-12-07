import type { ClusterStrength, ParsedEvidence } from "@/lib/cluster-view";
import { T } from "@/components/t";

const STRENGTH_STYLES: Record<ClusterStrength, { color: string; bg: string; label: string }> = {
  strong: { color: "text-good", bg: "bg-good", label: "Strong" },
  moderate: { color: "text-warn", bg: "bg-warn", label: "Moderate" },
  weak: { color: "text-bad", bg: "bg-bad", label: "Weak" },
};

/** Visual strength meter for a cluster. */
export function StrengthMeter({ level, score }: { level: ClusterStrength; score: number }) {
  const s = STRENGTH_STYLES[level];
  return (
    <div className="flex items-center gap-2" title={`Cluster strength: ${score}%`}>
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-raised">
        <div className={`h-full rounded-full ${s.bg} transition-all duration-500`} style={{ width: `${score}%` }} />
      </div>
      <span className={`text-[11px] font-semibold ${s.color}`}><T s={s.label} /></span>
    </div>
  );
}

/** Evidence breakdown as small visual bars. */
export function EvidenceBreakdown({ evidence }: { evidence: ParsedEvidence }) {
  if (!evidence.edges && !evidence.kinds.length) return <span className="text-xs text-muted"><T s={"No evidence summary stored (cluster built before versioning)."} /></span>;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
      {evidence.edges !== null ? (
        <div className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-accent" />
          <span className="tabular-nums font-medium">{evidence.edges}</span>
          <span className="text-muted"><T s={"edges"} /></span>
          {evidence.items ? <span className="text-muted">({evidence.items} <T s={"evidence records"} />)</span> : null}
        </div>
      ) : null}
      {evidence.kinds.map(([kind, count]) => (
        <div key={kind} className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-info" />
          <span className="tabular-nums font-medium">{count}</span>
          <span className="text-muted">{kind}</span>
        </div>
      ))}
      {evidence.avgConfidence !== null ? (
        <div className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-good" />
          <span className="text-muted"><T s={"confidence"} /></span>
          <span className="tabular-nums font-medium">{(evidence.avgConfidence * 100).toFixed(0)}%</span>
          {evidence.minConfidence !== null ? <span className="text-muted">(<T s={"min"} /> {(evidence.minConfidence * 100).toFixed(0)}%)</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Review status indicator with icon. */
export function ReviewStatus({ status, hint }: { status: string; hint: string }) {
  type Cfg = { icon: string; bg: string; text: string };
  const fallback: Cfg = { icon: "○", bg: "bg-raised", text: "text-muted" };
  const configs: Record<string, Cfg> = {
    unreviewed: fallback,
    confirmed: { icon: "✓", bg: "bg-good/15", text: "text-good" },
    dismissed: { icon: "✕", bg: "bg-bad/15", text: "text-bad" },
    changed: { icon: "△", bg: "bg-warn/15", text: "text-warn" },
  };
  const c = configs[status] ?? fallback;
  return (
    <span title={hint} className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${c.bg} ${c.text}`}>
      <span className="text-sm">{c.icon}</span>
      {status === "unreviewed" ? <T s={"Needs Review"} /> : status === "confirmed" ? <T s={"Confirmed"} /> : status === "dismissed" ? <T s={"Dismissed"} /> : <T s={"Changed Since Review"} />}
    </span>
  );
}
