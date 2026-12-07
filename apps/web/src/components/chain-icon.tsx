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

const ICONS: Record<Chain, (props: { size: number }) => ReactNode> = {
  solana: SolanaIcon,
  ethereum: EthereumIcon,
  base: BaseIcon,
  bnb: BnbIcon,
  robinhood: RobinhoodIcon,
};

/** Native SVG icon for a blockchain network. */
export function ChainIcon({ chain, size = 16 }: { chain: Chain; size?: number }) {
  const Icon = ICONS[chain];
  return <span className="inline-flex shrink-0" style={{ width: size, height: size }}><Icon size={size} /></span>;
}
