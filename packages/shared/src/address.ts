import type { Chain } from "./types";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;

export class InvalidAddressError extends Error {
  constructor(
    public readonly chain: string,
    message: string,
  ) {
    super(message);
    this.name = "InvalidAddressError";
  }
}

/**
 * Validate and normalize an address WITH chain context.
 * - Solana: base58, 32-44 chars, case-sensitive (kept as-is).
 * - EVM chains: 0x + 40 hex, lower-cased (checksum casing is not identity).
 * Throws InvalidAddressError. Never guesses a chain from the address shape.
 */
export function normalizeAddress(chain: Chain, raw: string): string {
  const address = (raw ?? "").trim();
  if (!address) throw new InvalidAddressError(chain, "Address is empty");
  if (chain === "solana") {
    if (address.length < 32 || address.length > 44 || !BASE58.test(address)) {
      throw new InvalidAddressError(chain, "Not a valid Solana address (base58, 32-44 chars)");
    }
    return address;
  }
  if (!EVM.test(address)) {
    throw new InvalidAddressError(chain, `Not a valid ${chain} address (0x + 40 hex chars)`);
  }
  return address.toLowerCase();
}

export function isValidAddress(chain: Chain, raw: string): boolean {
  try {
    normalizeAddress(chain, raw);
    return true;
  } catch {
    return false;
  }
}

export function shortAddress(address: string, head = 4, tail = 4): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

const EXPLORERS: Record<Chain, (a: string) => string> = {
  solana: (a) => `https://solscan.io/account/${a}`,
  base: (a) => `https://basescan.org/address/${a}`,
  ethereum: (a) => `https://etherscan.io/address/${a}`,
  bnb: (a) => `https://bscscan.com/address/${a}`,
  robinhood: (a) => `https://robinhoodchain.blockscout.com/address/${a}`,
};

export function explorerTxUrl(chain: Chain, signature: string): string {
  return chain === "solana" ? `https://solscan.io/tx/${signature}` : `${EXPLORERS[chain]("x").replace(/\/(address|account)\/x$/, "")}/tx/${signature}`;
}

export function explorerUrl(chain: Chain, address: string): string {
  return EXPLORERS[chain](address);
}
