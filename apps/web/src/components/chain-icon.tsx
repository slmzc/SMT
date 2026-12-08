import type { ReactNode } from "react";
import type { Chain } from "@smia/shared";

/**
 * Native SVG icons for each supported chain.
 * Simplified, recognizable logos that render at any size.
 */

function SolanaIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#000" />
      <defs>
        <linearGradient id="sol-g" x1="6" y1="18" x2="18" y2="6">
          <stop stopColor="#9945FF" />
          <stop offset="0.5" stopColor="#14F195" />
          <stop offset="1" stopColor="#00D1FF" />
        </linearGradient>
      </defs>
      <path d="M7.5 15.5h8.3l1.7-1.7H9.2L7.5 15.5z" fill="url(#sol-g)" />
      <path d="M7.5 10.2l1.7-1.7h8.3l-1.7 1.7H7.5z" fill="url(#sol-g)" />
      <path d="M7.5 12.85h8.3l1.7 1.7H9.2l-1.7-1.7z" fill="url(#sol-g)" />
    </svg>
  );
}

function EthereumIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#627EEA" />
      <path d="M12 4v5.95l5 2.24L12 4z" fill="#fff" fillOpacity="0.6" />
      <path d="M12 4L7 12.19l5-2.24V4z" fill="#fff" />
      <path d="M12 16.48v3.51l5.01-6.93L12 16.48z" fill="#fff" fillOpacity="0.6" />
      <path d="M12 19.99v-3.51L7 13.06l5 6.93z" fill="#fff" />
      <path d="M12 15.43l5-3.24-5-2.24v5.48z" fill="#fff" fillOpacity="0.2" />
      <path d="M7 12.19l5 3.24V9.95l-5 2.24z" fill="#fff" fillOpacity="0.6" />
    </svg>
  );
}

function BaseIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#0052FF" />
      <path d="M12 19.5a7.5 7.5 0 1 1 0-15 7.12 7.12 0 0 0 0 15z" fill="#fff" />
    </svg>
  );
}

function BnbIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#F3BA2F" />
      <path d="M12 6.5l1.8 1.8-1.8 1.8-1.8-1.8L12 6.5zm-3.7 3.7L10.1 12l-1.8 1.8-1.8-1.8 1.8-1.8zm7.4 0L17.5 12l-1.8 1.8-1.8-1.8 1.8-1.8zM12 13.8l1.8 1.8-1.8 1.8-1.8-1.8L12 13.8z" fill="#fff" />
    </svg>
  );
}

function RobinhoodIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#00C805" />
      <path d="M8 16V9.5L12 7l4 2.5V16l-4-2-4 2z" fill="#fff" />
    </svg>
  );
}

/** Brand colors for each chain (circle fill). */
const CHAIN_COLORS: Record<string, string> = {
  solana: "#000", ethereum: "#627EEA", base: "#0052FF", bnb: "#F3BA2F", robinhood: "#00C805",
  polygon: "#8247E5", arbitrum: "#2D374B", optimism: "#FF0420", avalanche: "#E84142",
  linea: "#61DFFF", scroll: "#FFBE98", zksync: "#4E529A", gnosis: "#04795B", mantle: "#000",
  sonic: "#6D28D9", celo: "#FCFF52", cronos: "#002D74", sei: "#990000", metis: "#00D2FF",
  mode: "#DFFE00", berachain: "#7C3AED", ronin: "#1273EA", boba: "#CCFF00", opbnb: "#F3BA2F",
  worldchain: "#000", unichain: "#FF007A", apechain: "#0054FA", astar: "#0070EB",
  kaia: "#BFF009", zetachain: "#005F38", xlayer: "#000", soneium: "#FF5500",
  abstract: "#0066FF", bob: "#F7931A", frax: "#000", flow: "#00EF8B",
  hyperliquid: "#70E000", lens: "#00501E", monad: "#836EF9", megaeth: "#FF4500",
  ink: "#7C3AED", zora: "#000",
};

/** First letter badge for chains without custom icons. */
function GenericChainIcon({ chain, size }: { chain: string; size: number }) {
  const fill = CHAIN_COLORS[chain] ?? "#555";
  const letter = (chain[0] ?? "?").toUpperCase();
  const textFill = ["#FCFF52", "#DFFE00", "#CCFF00", "#BFF009", "#FFBE98"].includes(fill) ? "#000" : "#fff";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <circle cx="12" cy="12" r="12" fill={fill} />
      <text x="12" y="16.5" textAnchor="middle" fill={textFill} fontSize="13" fontWeight="bold" fontFamily="system-ui, sans-serif">{letter}</text>
    </svg>
  );
}

const ICONS: Partial<Record<string, (props: { size: number }) => ReactNode>> = {
  solana: SolanaIcon,
  ethereum: EthereumIcon,
  base: BaseIcon,
  bnb: BnbIcon,
  robinhood: RobinhoodIcon,
};

/** Native SVG icon for a blockchain network. Falls back to a colored letter badge. */
export function ChainIcon({ chain, size = 16 }: { chain: Chain; size?: number }) {
  const Icon = ICONS[chain];
  if (Icon) return <span className="inline-flex shrink-0" style={{ width: size, height: size }}><Icon size={size} /></span>;
  return <span className="inline-flex shrink-0" style={{ width: size, height: size }}><GenericChainIcon chain={chain} size={size} /></span>;
}
