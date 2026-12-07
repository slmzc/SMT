"use client";

import type { TradeSignalInput, TradeSignalResult } from "@smia/shared";
import { AiInsightPanel, SignalCommentaryDisplay } from "./ai-insight-panel";
import { aiSignalCommentaryAction } from "@/app/ai-actions";
import { useT } from "./lang";

interface Props {
  aiEnabled: boolean;
  tokenSymbol: string;
  tokenName: string;
  walletCount: number;
  walletLabels: string[];
  windowHours: number;
  riskStatus: string;
}

export function AiSignalSection(props: Props) {
  const t = useT();

  const input: TradeSignalInput = {
    tokenSymbol: props.tokenSymbol,
    tokenName: props.tokenName,
    walletCount: props.walletCount,
    walletLabels: props.walletLabels,
    windowHours: props.windowHours,
    riskStatus: props.riskStatus,
  };

  return (
    <AiInsightPanel
      title={t("AI Signal Commentary")}
      disabled={!props.aiEnabled}
      action={aiSignalCommentaryAction}
      inputJson={JSON.stringify(input)}
    >
      {(result) => <SignalCommentaryDisplay result={result as unknown as TradeSignalResult} />}
    </AiInsightPanel>
  );
}
