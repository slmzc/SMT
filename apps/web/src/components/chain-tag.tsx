import { CHAIN_NAMES, type Chain } from "@smia/shared";

/** The app's own coloured letter marks, not the networks' logos. The name is always shown or given as a title. */
const MARK: Record<Chain, [string, string]> = { solana: ["S", "#7c3aed"], ethereum: ["E", "#475569"], base: ["B", "#2563eb"], bnb: ["BN", "#b45309"], robinhood: ["R", "#15803d"] };

export function ChainMark({ chain, size = 14 }: { chain: Chain; size?: number }) {
  const [letters, color] = MARK[chain];
  return <span aria-hidden title={CHAIN_NAMES[chain]} style={{ width: size, height: size, background: color, fontSize: size * (letters.length > 1 ? 0.45 : 0.6) }} className="grid shrink-0 place-items-center rounded-full font-bold leading-none text-white">{letters}</span>;
}

export function ChainTag({ chain }: { chain: Chain }) {
  return <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-muted"><ChainMark chain={chain} />{CHAIN_NAMES[chain]}</span>;
}
