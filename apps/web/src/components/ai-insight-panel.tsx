"use client";

import { useState, useTransition } from "react";
import { useT } from "./lang";
import type { ActionState } from "./action-form";
import type { WalletAnalysisResult, AutoNamingResult, TradeSignalResult } from "@smia/shared";

// ── Shared AI badge ──────────────────────────────────

export function AiBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-purple-500/15 px-2 py-0.5 text-xs font-medium text-purple-400 ring-1 ring-purple-500/30">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2L2 7l10 5 10-5-10-5z" />
        <path d="M2 17l10 5 10-5" />
        <path d="M2 12l10 5 10-5" />
      </svg>
      AI
    </span>
  );
}

// ── AI Insight container ─────────────────────────────

interface AiInsightPanelProps {
  title: string;
  /** If true, show "AI disabled" message instead of the button. */
  disabled?: boolean;
  /** Server action to call. */
  action: (prev: ActionState | null, fd: FormData) => Promise<ActionState>;
  /** Serialized input to pass to the action. */
  inputJson: string;
  /** Render the parsed result. */
  children: (result: Record<string, unknown>) => React.ReactNode;
}

export function AiInsightPanel({ title, disabled, action, inputJson, children }: AiInsightPanelProps) {
  const t = useT();
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (disabled) {
    return (
      <div className="rounded-lg border border-line/40 bg-card/50 p-4">
        <div className="flex items-center gap-2 mb-2">
          <AiBadge />
          <span className="text-sm font-medium text-fg">{title}</span>
        </div>
        <p className="text-xs text-muted">{t("AI features are not enabled. Configure AI_PROVIDER and set AI_ENABLED=true in your environment.")}</p>
      </div>
    );
  }

  const run = () => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("input", inputJson);
      try {
        const res = await action(null, fd);
        if (res.ok) {
          try { setResult(JSON.parse(res.message) as Record<string, unknown>); } catch { setResult({ _raw: res.message }); }
        } else {
          setError(res.message);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });
  };

  return (
    <div className="rounded-lg border border-purple-500/20 bg-card/50 p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <AiBadge />
          <span className="text-sm font-medium text-fg">{title}</span>
        </div>
        {!result && (
          <button
            onClick={run}
            disabled={pending}
            className="rounded-md bg-purple-600 px-3 py-1 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-50 transition-colors"
          >
            {pending ? t("Analyzing...") : t("Analyze")}
          </button>
        )}
      </div>
      {pending && (
        <div className="flex items-center gap-2 text-xs text-muted animate-pulse">
          <div className="h-1.5 w-1.5 rounded-full bg-purple-400 animate-bounce" />
          {t("AI is thinking...")}
        </div>
      )}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
      {result && <div className="mt-1">{children(result)}</div>}
    </div>
  );
}

// ── Wallet Analysis Display ──────────────────────────

export function WalletAnalysisDisplay({ result }: { result: WalletAnalysisResult }) {
  const t = useT();
  const strategyLabels: Record<string, string> = {
    sniper: "🎯 Sniper", swing_trader: "📊 Swing Trader", accumulator: "🏦 Accumulator",
    day_trader: "⚡ Day Trader", whale: "🐋 Whale", bot: "🤖 Bot", market_maker: "⚙️ Market Maker", unknown: "❓ Unknown",
  };
  const riskColors = ["", "text-green-400", "text-green-300", "text-yellow-400", "text-orange-400", "text-red-400"];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span className="text-sm font-medium">{strategyLabels[result.strategy] ?? result.strategy}</span>
        <span className={`text-xs font-medium ${riskColors[result.riskLevel] ?? ""}`}>
          {t("Risk")}: {result.riskLevel}/5
        </span>
      </div>
      <p className="text-sm text-muted leading-relaxed">{result.summary}</p>
      {result.observations.length > 0 && (
        <ul className="space-y-1">
          {result.observations.map((obs, i) => (
            <li key={i} className="text-xs text-muted flex gap-2">
              <span className="text-purple-400 shrink-0">•</span>
              {obs}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Auto-Naming Display ──────────────────────────────

export function AutoNamingDisplay({ result, onApply }: { result: AutoNamingResult; onApply?: (label: string) => void }) {
  const t = useT();
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-fg">{result.suggestedLabel}</span>
        <span className="text-xs text-muted">({(result.confidence * 100).toFixed(0)}% {t("confidence")})</span>
        {onApply && (
          <button onClick={() => onApply(result.suggestedLabel)} className="ml-auto rounded bg-purple-600 px-2 py-0.5 text-xs text-white hover:bg-purple-500">
            {t("Apply")}
          </button>
        )}
      </div>
      <p className="text-xs text-muted">{result.reasoning}</p>
      {result.alternatives.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          {result.alternatives.map((alt) => (
            <button key={alt} onClick={() => onApply?.(alt)} className="rounded-full border border-line/40 px-2 py-0.5 text-xs text-muted hover:text-fg hover:border-purple-500/40 transition-colors">
              {alt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Signal Commentary Display ────────────────────────

export function SignalCommentaryDisplay({ result }: { result: TradeSignalResult }) {
  const t = useT();
  const confluenceColors = { weak: "text-yellow-400", moderate: "text-blue-400", strong: "text-green-400" };
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className={`text-xs font-medium uppercase ${confluenceColors[result.confluence]}`}>
          {result.confluence} {t("confluence")}
        </span>
      </div>
      <p className="text-sm text-muted leading-relaxed">{result.commentary}</p>
      {result.caveats.length > 0 && (
        <div className="space-y-1">
          <span className="text-xs font-medium text-yellow-400">⚠ {t("Considerations")}:</span>
          {result.caveats.map((c, i) => (
            <p key={i} className="text-xs text-muted pl-4">• {c}</p>
          ))}
        </div>
      )}
    </div>
  );
}
