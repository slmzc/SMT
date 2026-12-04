import type { Chain } from "./types";
import type { EntityKind, KnownEntity } from "./relationships";

/**
 * Built-in registry: ONLY on-chain programs whose addresses are public protocol constants.
 * Exchange hot wallets, bridges, treasuries and faucets are NOT guessed here: addresses change and a wrong label
 * would corrupt evidence. Add them in the Relationship Explorer (stored in `known_entities`, audited).
 * Unlabelled hubs are additionally caught by the hub heuristic in the tracer.
 */
export const BUILTIN_ENTITIES: readonly KnownEntity[] = [
  { chain: "solana", address: "11111111111111111111111111111111", kind: "service", label: "System Program", source: "builtin" },
  { chain: "solana", address: "ComputeBudget111111111111111111111111111111", kind: "service", label: "Compute Budget Program", source: "builtin" },
  { chain: "solana", address: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", kind: "service", label: "SPL Token Program", source: "builtin" },
  { chain: "solana", address: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", kind: "service", label: "Associated Token Program", source: "builtin" },
  { chain: "solana", address: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", kind: "router", label: "Jupiter Aggregator v6", source: "builtin" },
  { chain: "solana", address: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", kind: "lp", label: "Raydium AMM v4", source: "builtin" },
  { chain: "solana", address: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", kind: "lp", label: "Orca Whirlpools", source: "builtin" },
  // The accounts that own the token vaults of every Raydium pool of that type. Derived from the seeds and program ids in
  // https://docs.raydium.io/solana-fundamentals/pdas-and-cpis (AMM v4: "amm authority"; CPMM: "vault_and_lp_mint_auth_seed").
  { chain: "solana", address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", kind: "lp", label: "Raydium AMM v4 pools", source: "builtin" },
  { chain: "solana", address: "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL", kind: "lp", label: "Raydium CPMM pools", source: "builtin" },
];

export interface EntityIndex {
  get(chain: Chain, address: string): KnownEntity | undefined;
  has(chain: Chain, address: string): boolean;
  all(): KnownEntity[];
}

/** User/DB entries override built-ins with the same chain+address. */
export function buildEntityIndex(extra: readonly KnownEntity[] = [], builtin: readonly KnownEntity[] = BUILTIN_ENTITIES): EntityIndex {
  const m = new Map<string, KnownEntity>();
  for (const e of [...builtin, ...extra]) m.set(`${e.chain}|${e.address}`, e);
  return {
    get: (c, a) => m.get(`${c}|${a}`),
    has: (c, a) => m.has(`${c}|${a}`),
    all: () => [...m.values()],
  };
}

export const ENTITY_KIND_LABEL: Record<EntityKind, string> = {
  exchange: "Exchange",
  bridge: "Bridge",
  router: "Router / aggregator",
  lp: "Liquidity pool / AMM",
  treasury: "Treasury",
  faucet: "Faucet",
  service: "Service / program",
};
