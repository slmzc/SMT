"use server";

import { buildEntityIndex, isValidAddress, moneyLinks, shortAddress, type MoneyLink } from "@smia/shared";
import { logger } from "@/lib/logger";
import { getRepository } from "@/lib/repository";

export interface Neighbourhood { links: MoneyLink[]; names: Record<string, { label: string; service: boolean }> }

/** The stored money links of one address, for opening it up in the drawing. No provider calls. */
export async function neighboursAction(address: string): Promise<Neighbourhood | null> {
  try {
    if (typeof address !== "string" || !isValidAddress("solana", address)) return null;
    const repo = await getRepository();
    const links = moneyLinks(address, await repo.listRelationships({ chain: "solana", address, limit: 200 }), 12);
    const addresses = [...new Set([address, ...links.flatMap((l) => [l.from, l.to])])];
    const [lookup, known] = await Promise.all([repo.lookupWallets("solana", addresses), repo.listKnownEntities("solana")]);
    const entities = buildEntityIndex(known);
    return {
      links,
      names: Object.fromEntries(addresses.map((a) => [a, { label: entities.get("solana", a)?.label ?? lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4), service: Boolean(entities.get("solana", a)) }])),
    };
  } catch (e) {
    logger.error("neighboursAction failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
