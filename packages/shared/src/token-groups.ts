import { coinFamily, verifiedCounterparts } from "./cross-chain";
import { verifiedCoin } from "./verified-coins";
import type { Chain } from "./types";

/**
 * Cross-chain token groups.
 *
 * A group ties together token records that represent "the same coin" on different networks.
 * Primary method is **manual linking** from the token detail page.
 *
 * Auto-detection (conservative, only high-confidence matches):
 *  1. Verified-coin family (USDC on Solana + USDC on Ethereum → same group)
 *  2. Same EVM address on different chains (identical deployment)
 *
 * NOT auto-grouped (requires manual linking):
 *  3. Same symbol + name match — too unreliable (different coins share names;
 *     abandoned contracts on deprecated networks create false positives)
 *
 * The group stores canonical symbol/name/logo; individual token records keep their own chain-specific data.
 */

export interface TokenGroup {
  id: string;
  symbol: string;
  name: string | null;
  logoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TokenGroupMember {
  tokenId: string;
  chain: Chain;
  address: string;
  symbol: string | null;
  name: string | null;
  logoUrl: string | null;
}

export interface TokenGroupWithMembers extends TokenGroup {
  members: TokenGroupMember[];
}

export type GroupMatchBasis = "verified" | "same-address" | "name-symbol";

export interface GroupCandidate {
  /** The existing token record that could be grouped with the new one. */
  tokenId: string;
  chain: Chain;
  address: string;
  symbol: string;
  basis: GroupMatchBasis;
}

/**
 * Given a new token being added, find existing token records that could be grouped with it.
 * Returns candidate matches with their basis.
 *
 * @param newChain - chain of the token being added
 * @param newAddress - normalized address
 * @param newSymbol - symbol of the token being added
 * @param newName - name of the token being added
 * @param existingTokens - all existing tokens in the database (from other chains)
 */
export function findGroupCandidates(
  newChain: Chain,
  newAddress: string,
  newSymbol: string,
  newName: string | null,
  existingTokens: Array<{ id: string; chain: Chain; address: string; symbol: string | null; name: string | null; groupId: string | null }>,
): GroupCandidate[] {
  const candidates: GroupCandidate[] = [];
  const seen = new Set<string>();

  // 1. Verified-coin family
  const verified = verifiedCoin(newChain, newAddress);
  if (verified) {
    const family = coinFamily(verified.symbol);
    for (const t of existingTokens) {
      if (t.chain === newChain) continue;
      const v = verifiedCoin(t.chain, t.address);
      if (v && coinFamily(v.symbol) === family && !seen.has(t.id)) {
        candidates.push({ tokenId: t.id, chain: t.chain, address: t.address, symbol: v.symbol, basis: "verified" });
        seen.add(t.id);
      }
    }
  }

  // 2. Same address on other EVM chains
  if (newChain !== "solana") {
    const lowerAddr = newAddress.toLowerCase();
    for (const t of existingTokens) {
      if (t.chain === newChain || t.chain === "solana") continue;
      if (t.address.toLowerCase() === lowerAddr && !seen.has(t.id)) {
        candidates.push({ tokenId: t.id, chain: t.chain, address: t.address, symbol: t.symbol ?? "", basis: "same-address" });
        seen.add(t.id);
      }
    }
  }

  // 3. Same symbol + name
  if (newSymbol) {
    const normSym = newSymbol.toLowerCase().trim();
    const normName = newName?.toLowerCase().trim();
    for (const t of existingTokens) {
      if (t.chain === newChain || seen.has(t.id)) continue;
      if (!t.symbol) continue;
      const tSym = t.symbol.toLowerCase().trim();
      if (tSym !== normSym) continue;
      // Symbol match: also need name match if both have names
      if (normName && t.name) {
        const tName = t.name.toLowerCase().trim();
        if (tName === normName) {
          candidates.push({ tokenId: t.id, chain: t.chain, address: t.address, symbol: t.symbol, basis: "name-symbol" });
          seen.add(t.id);
        }
      }
    }
  }

  return candidates;
}

/**
 * Repository interface for token groups, to be implemented by both memory and Supabase adapters.
 */
export interface TokenGroupRepository {
  createGroup(symbol: string, name: string | null, logoUrl: string | null): Promise<TokenGroup>;
  getGroup(id: string): Promise<TokenGroupWithMembers | null>;
  /** Add a token to a group. */
  addToGroup(groupId: string, tokenId: string): Promise<void>;
  /** Remove a token from its group. */
  removeFromGroup(tokenId: string): Promise<void>;
  /** List all groups with their members. */
  listGroups(): Promise<TokenGroupWithMembers[]>;
  /** Find a group that contains a token. */
  findGroupByToken(tokenId: string): Promise<TokenGroupWithMembers | null>;
  /** Delete a group (members get group_id set to null). */
  deleteGroup(id: string): Promise<void>;
}
