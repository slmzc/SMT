"use client";

import { useTransition } from "react";
import { discoverTokensAction } from "@/app/tokens/discover-actions";
import { T } from "@/components/t";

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
      {pending ? <T s={"Discovering…"} /> : <T s={"Run token discovery"} />}
    </button>
  );
}
