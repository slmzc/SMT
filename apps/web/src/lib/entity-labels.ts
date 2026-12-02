import "server-only";
import { CHAINS, isEntityLabelRepository, isLabelProjection, type EntityLabelRecord, type EntityLabelRepository, type KnownEntity, type WalletRepository } from "@smia/shared";
import { getRepository } from "./repository";

export async function getEntityLabelRepository(): Promise<WalletRepository & EntityLabelRepository> {
  const repo = await getRepository();
  if (!isEntityLabelRepository(repo)) throw new Error("This repository does not support entity labels.");
  return repo as WalletRepository & EntityLabelRepository;
}

export interface LabelContext {
  repo: WalletRepository & EntityLabelRepository;
  /** Every stored label, retracted ones included. */
  all: EntityLabelRecord[];
  /** Builtin + registry entities only (label projections removed), for every chain. */
  baseline: KnownEntity[];
}

/** One load for the labels page and the import/retract actions. */
export async function loadLabelContext(): Promise<LabelContext> {
  const repo = await getEntityLabelRepository();
  const [all, perChain] = await Promise.all([repo.listEntityLabels({ includeRetracted: true, limit: 20000 }), Promise.all(CHAINS.map((c) => repo.listKnownEntities(c)))]);
  return { repo, all, baseline: perChain.flat().filter((e) => !isLabelProjection(e)) };
}
