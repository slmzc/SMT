"use client";

import type { AlertSummaryInput, AlertSummaryResult } from "@smia/shared";
import { AiInsightPanel } from "./ai-insight-panel";
import { aiAlertSummaryAction } from "@/app/ai-actions";
import { useT } from "./lang";

interface Props {
  aiEnabled: boolean;
  sentCount: number;
  healthIssues: string[];
}

export function AiAlertSummarySection({ aiEnabled, sentCount, healthIssues }: Props) {
  const t = useT();

  const input: AlertSummaryInput = {
    period: "daily",
    newSignals: 0,
    dismissedSignals: 0,
    activeSignals: sentCount,
    topTokens: [],
    newWallets: 0,
    statusChanges: [],
    healthIssues,
  };

  return (
    <AiInsightPanel
      title={t("AI Alert Summary")}
      disabled={!aiEnabled}
      action={aiAlertSummaryAction}
      inputJson={JSON.stringify(input)}
    >
      {(result) => {
        const r = result as unknown as AlertSummaryResult;
        return (
          <div className="space-y-3">
            <p className="text-sm text-muted leading-relaxed whitespace-pre-line">{r.digest}</p>
            {r.actionItems.length > 0 && (
              <div>
                <span className="text-xs font-medium text-purple-400">{t("Action items")}:</span>
                <ul className="mt-1 space-y-1">
                  {r.actionItems.map((item, i) => (
                    <li key={i} className="text-xs text-muted flex gap-2">
                      <span className="text-purple-400 shrink-0">→</span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      }}
    </AiInsightPanel>
  );
}
