"use client";

import { useTransition } from "react";
import { discoverTokensAction } from "@/app/tokens/discover-actions";

export function TokenDiscoveryRun({ liveMode }: { liveMode: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn"
      disabled={pending || !liveMode}
      title={liveMode ? "Fetch recent tokens from the configured discovery provider" : "Automatic discovery requires live database mode"}
      onClick={() => start(async () => { await discoverTokensAction(); })}
    >
      {pending ? "Discovering…" : "Run token discovery"}
    </button>
  );
}
