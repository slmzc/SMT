import { CHAIN_NAMES, type Chain } from "@smia/shared";
import { ChainIcon } from "./chain-icon";

/** Coloured letter fallback kept for aria-label purposes, but the main display is the native SVG icon. */

export function ChainMark({ chain, size = 14 }: { chain: Chain; size?: number }) {
  return <ChainIcon chain={chain} size={size} />;
}

export function ChainTag({ chain }: { chain: Chain }) {
  return <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-muted"><ChainIcon chain={chain} size={14} />{CHAIN_NAMES[chain]}</span>;
}
