"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { refreshTokenMarketAction } from "@/app/tokens/[id]/actions";
import { T } from "@/components/t";

/**
 * Reads the token's price, liquidity, volume and market cap again each time its page is opened, then redraws only what
 * changed. A failure leaves the stored figures (with their time) in place.
 */
export function AutoRefreshMarket({ tokenId, enabled }: { tokenId: string; enabled: boolean }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [state, setState] = useState<"idle" | "reading" | "done">("idle");
  const started = useRef(false);
  useEffect(() => {
    if (!enabled || started.current) return;
    started.current = true;
    setState("reading");
    void refreshTokenMarketAction(tokenId)
      .then((changed) => { if (changed) start(() => router.refresh()); })
      .catch(() => {})
      .finally(() => setState("done"));
  }, [enabled, tokenId, router]);
  if (state !== "reading") return null;
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span aria-hidden className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
      <T s={"Updating prices…"} />
    </span>
  );
}
