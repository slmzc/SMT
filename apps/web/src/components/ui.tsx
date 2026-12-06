import type { ReactNode } from "react";

type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";
const TONES: Record<Tone, string> = {
  neutral: "border-line/60 text-muted bg-raised/60",
  good: "border-good/30 text-good bg-good/8",
  warn: "border-warn/30 text-warn bg-warn/8",
  bad: "border-bad/30 text-bad bg-bad/8",
  info: "border-info/30 text-info bg-info/8",
  accent: "border-accent/30 text-accent bg-accent/8",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${TONES[tone]}`}>
      {children}
    </span>
  );
}

const EVIDENCE = {
  observed: { tone: "good", text: "Observed", hint: "Seen directly in chain/provider data" },
  calculated: { tone: "info", text: "Calculated", hint: "Computed from observed data" },
  estimated: { tone: "warn", text: "Estimated", hint: "Estimate — data may be incomplete" },
  inference: { tone: "warn", text: "Inference", hint: "Inferred from evidence, not proven" },
  synthetic: { tone: "bad", text: "Synthetic", hint: "Demo data, not real chain data" },
} as const satisfies Record<string, { tone: Tone; text: string; hint: string }>;

/** Roadmap 2.1: every datum is labelled as observed / calculated / estimated / inference / synthetic. */
export function EvidenceBadge({ kind }: { kind: keyof typeof EVIDENCE }) {
  const e = EVIDENCE[kind];
  return <Badge tone={e.tone} title={e.hint}>{e.text}</Badge>;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="animate-fade-in mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1.5 max-w-3xl text-sm text-muted leading-relaxed">{subtitle}</p> : null}
        <div className="accent-line mt-3 w-16" />
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card card-pad group relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-br from-accent/[0.03] to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="relative">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</div>
        <div className="stat-value mt-1">{value}</div>
        {hint ? <div className="mt-1.5 text-xs text-muted">{hint}</div> : null}
      </div>
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: Tone; title: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className={`animate-fade-in rounded-xl border px-4 py-3 text-sm ${TONES[tone]}`}>
      <div className="font-semibold">{title}</div>
      {children ? <div className="mt-1 text-fg/75 leading-relaxed">{children}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="animate-scale-in rounded-2xl border-2 border-dashed border-line/50 px-6 py-12 text-center">
      <div className="font-semibold text-fg/80">{title}</div>
      {children ? <div className="mx-auto mt-2 max-w-md text-sm text-muted leading-relaxed">{children}</div> : null}
    </div>
  );
}
