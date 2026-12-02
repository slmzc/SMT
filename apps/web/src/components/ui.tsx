import type { ReactNode } from "react";

type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";
const TONES: Record<Tone, string> = {
  neutral: "border-line text-muted",
  good: "border-good/40 text-good bg-good/10",
  warn: "border-warn/40 text-warn bg-warn/10",
  bad: "border-bad/40 text-bad bg-bad/10",
  info: "border-info/40 text-info bg-info/10",
  accent: "border-accent/40 text-accent bg-accent/10",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>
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
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card card-pad">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: Tone; title: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className={`rounded-lg border px-3 py-2.5 text-sm ${TONES[tone]}`}>
      <div className="font-medium">{title}</div>
      {children ? <div className="mt-0.5 text-fg/80">{children}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center">
      <div className="font-medium">{title}</div>
      {children ? <div className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</div> : null}
    </div>
  );
}
