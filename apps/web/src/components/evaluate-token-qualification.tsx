"use client";

import { useTransition } from "react";
import { evaluateTokenQualificationAction } from "@/app/tokens/[id]/actions";

export function EvaluateTokenQualificationButton({ tokenId, liveMode }: { tokenId: string; liveMode: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await evaluateTokenQualificationAction(tokenId); })}>
      {pending ? "Evaluating…" : "Run qualification"}
    </button>
  );
}
