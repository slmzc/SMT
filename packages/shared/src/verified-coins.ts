import { SOL_MINT, USDC_MINT, USDT_MINT } from "./analytics";
import type { Chain } from "./types";

/**
 * Well-known coins whose contract address was checked against a published page (the `source` of each entry) on
 * VERIFIED_CHECKED_AT. "Verified" means "this address is the coin it says it is" — nothing about safety or price.
 * Add an entry only with a source; when an address cannot be checked, leave it out.
 *
 *  - native:  issued on this chain by the coin's own issuer
 *  - wrapped: the chain coin as a token (WETH, WBNB, wSOL)
 *  - bridged: moved from another chain by a bridge; not issued by the original issuer
 *  - pegged:  a third party's own token backed 1:1 by the original (Binance-Peg)
 */
export type CoinKind = "native" | "wrapped" | "bridged" | "pegged";

export interface VerifiedCoin {
  chain: Chain;
  /** Lower case on EVM chains. */
  address: string;
  symbol: string;
  name: string;
  kind: CoinKind;
  issuer: string;
  source: string;
}

export const VERIFIED_CHECKED_AT = "2026-12-03";

const CIRCLE_USDC = "https://developers.circle.com/stablecoins/usdc-contract-addresses";
const CIRCLE_EURC = "https://developers.circle.com/stablecoins/eurc-contract-addresses";
const TETHER = "https://tether.to/en/supported-protocols/";
const PAXOS_PYUSD = "https://docs.paxos.com/guides/stablecoin/pyusd/mainnet";
const PAXOS_USDG = "https://docs.paxos.com/guides/stablecoin/usdg/mainnet";
const ROBINHOOD = "https://docs.robinhood.com/chain/contracts";
const BINANCE_PEG = "https://bscscan.com/tokens/label/binance-pegged";

const coin = (chain: Chain, address: string, symbol: string, name: string, kind: CoinKind, issuer: string, source: string): VerifiedCoin =>
  ({ chain, address, symbol, name, kind, issuer, source });

export const VERIFIED_COINS: readonly VerifiedCoin[] = [
  coin("solana", USDC_MINT, "USDC", "USD Coin", "native", "Circle", CIRCLE_USDC),
  coin("solana", USDT_MINT, "USDT", "Tether USD", "native", "Tether", TETHER),
  coin("solana", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", "PYUSD", "PayPal USD", "native", "Paxos", PAXOS_PYUSD),
  coin("solana", "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", "EURC", "Euro Coin", "native", "Circle", CIRCLE_EURC),
  coin("solana", SOL_MINT, "wSOL", "Wrapped SOL", "wrapped", "Solana Token Program", "https://solana.com/docs/tokens/basics/sync-native"),

  coin("ethereum", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "USDC", "USD Coin", "native", "Circle", CIRCLE_USDC),
  coin("ethereum", "0xdac17f958d2ee523a2206206994597c13d831ec7", "USDT", "Tether USD", "native", "Tether", TETHER),
  coin("ethereum", "0x6b175474e89094c44da98b954eedeac495271d0f", "DAI", "Dai Stablecoin", "native", "Sky (MakerDAO)", "https://docs.makerdao.com/smart-contract-modules/dai-module/dai-detailed-documentation"),
  coin("ethereum", "0x6c3ea9036406852006290770bedfcaba0e23a0e8", "PYUSD", "PayPal USD", "native", "Paxos", PAXOS_PYUSD),
  coin("ethereum", "0x1abaea1f7c830bd89acc67ec4af516284b1bc33c", "EURC", "Euro Coin", "native", "Circle", CIRCLE_EURC),
  coin("ethereum", "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", "WETH", "Wrapped Ether", "wrapped", "WETH9 contract", "https://ethereum.org/wrapped-eth"),

  coin("base", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "USDC", "USD Coin", "native", "Circle", CIRCLE_USDC),
  coin("base", "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42", "EURC", "Euro Coin", "native", "Circle", CIRCLE_EURC),
  coin("base", "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca", "USDbC", "USD Base Coin", "bridged", "Base bridge", "https://help.coinbase.com/en/coinbase/getting-started/crypto-education/usd-base-coin"),
  coin("base", "0x4200000000000000000000000000000000000006", "WETH", "Wrapped Ether", "wrapped", "Base predeploy", "https://docs.base.org/chain/base-contracts"),

  coin("bnb", "0x55d398326f99059ff775485246999027b3197955", "USDT", "Binance-Peg BSC-USD", "pegged", "Binance", BINANCE_PEG),
  coin("bnb", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "USDC", "Binance-Peg USD Coin", "pegged", "Binance", BINANCE_PEG),
  coin("bnb", "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", "WBNB", "Wrapped BNB", "wrapped", "WBNB contract", "https://www.bnbchain.org/zh-TW/blog/what-is-wbnb"),

  coin("robinhood", "0x5fc5360d0400a0fd4f2af552add042d716f1d168", "USDG", "Global Dollar", "native", "Paxos", PAXOS_USDG),
  coin("robinhood", "0x0bd7d308f8e1639fab988df18a8011f41eacad73", "WETH", "Wrapped Ether", "wrapped", "Robinhood Chain", ROBINHOOD),
];

const key = (chain: string, address: string) => `${chain}|${chain === "solana" ? address : address.toLowerCase()}`;
const BY_KEY = new Map(VERIFIED_COINS.map((c) => [key(c.chain, c.address), c]));

export const verifiedCoin = (chain: string, address: string): VerifiedCoin | null => BY_KEY.get(key(chain, address)) ?? null;

/**
 * Lookup when the page does not know the chain. Only Solana is answered then: the same 0x address can be a different
 * contract on another EVM chain, so an EVM token is never marked without its chain.
 */
export const verifiedFor = (address: string, chain?: string): VerifiedCoin | null =>
  verifiedCoin(chain ?? (address.startsWith("0x") ? "" : "solana"), address);

export const verifiedOnChain = (chain: string): VerifiedCoin[] => VERIFIED_COINS.filter((c) => c.chain === chain);
