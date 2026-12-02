"use client";

import { useTransition } from "react";
import { evaluateTokenQualificationAction } from "@/app/tokens/[id]/actions";
import { T } from "@/components/t";

export function EvaluateTokenQualificationButton({ tokenId, liveMode }: { tokenId: string; liveMode: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await evaluateTokenQualificationAction(tokenId); })}>
      {pending ? <T s={"Evaluating…"} /> : <T s={"Run qualification"} />}
    </button>
  );
}
