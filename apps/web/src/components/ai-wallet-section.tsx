"use client";

import type { WalletAnalysisInput, WalletAnalysisResult, AutoNamingInput, AutoNamingResult } from "@smia/shared";
import { AiInsightPanel, WalletAnalysisDisplay, AutoNamingDisplay } from "./ai-insight-panel";
import { aiAnalyzeWalletAction, aiSuggestNameAction } from "@/app/ai-actions";
import { useT } from "./lang";

interface Props {
  aiEnabled: boolean;
  address: string;
  chain: string;
  label?: string | null;
  tradeCount: number;
  lifecycleState: string;
  relationshipCount: number;
  recentTokens: string[];
  topTokensTraded: string[];
  knownRelationships: string[];
}

export function AiWalletSection(props: Props) {
  const t = useT();

  const analysisInput: WalletAnalysisInput = {
    address: props.address,
    chain: props.chain,
    label: props.label ?? undefined,
    tradeCount: props.tradeCount,
    lifecycleState: props.lifecycleState,
    relationshipCount: props.relationshipCount,
    recentTokens: props.recentTokens,
  };

  const namingInput: AutoNamingInput = {
    address: props.address,
    chain: props.chain,
    topTokensTraded: props.topTokensTraded,
    knownRelationships: props.knownRelationships,
  };

  return (
    <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
      <AiInsightPanel
        title={t("AI Wallet Analysis")}
        disabled={!props.aiEnabled}
        action={aiAnalyzeWalletAction}
        inputJson={JSON.stringify(analysisInput)}
      >
        {(result) => <WalletAnalysisDisplay result={result as unknown as WalletAnalysisResult} />}
      </AiInsightPanel>

      <AiInsightPanel
        title={t("AI Name Suggestion")}
        disabled={!props.aiEnabled}
        action={aiSuggestNameAction}
        inputJson={JSON.stringify(namingInput)}
      >
        {(result) => <AutoNamingDisplay result={result as unknown as AutoNamingResult} />}
      </AiInsightPanel>
    </div>
  );
}
