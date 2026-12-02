"use client";

import { useTransition } from "react";
import { refreshTokenResearchAction } from "@/app/tokens/[id]/actions";
import { T } from "@/components/t";

export function RefreshTokenResearchButton({ tokenId, liveMode }: { tokenId: string; liveMode: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await refreshTokenResearchAction(tokenId); })}>
      {pending ? <T s={"Refreshing…"} /> : <T s={"Refresh research"} />}
    </button>
  );
}
