import { ingestCandidates, type IngestContext, type IngestStats } from "./discovery-ingest";
import type { DiscoveryRepository } from "./discovery-repository";
import { previewSeedList, seedSourceId, seedToRawCandidates, type SeedPreview } from "./seed-list";
import type { WalletRepository } from "./repository";
import type { Chain } from "./types";

export class SeedImportRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedImportRefusedError";
  }
}

export interface SeedImportResult {
  preview: SeedPreview;
  stats: IngestStats;
  /** Wallet labels set from the list (only where the wallet had no label). */
  labelsSet: number;
  /** Always 0: a seed import never calls a provider. */
  apiCalls: 0;
}

/**
 * Confirmed seed import. The text is parsed AGAIN here (the preview the user saw is not trusted), then everything goes through
 * ingestCandidates, the same pipeline as every other source. Refuses an oversized paste instead of cutting it.
 */
export async function importSeedList(
  wallets: WalletRepository,
  discovery: DiscoveryRepository,
  input: { chain: Chain; name: string; text: string; ingest: IngestContext },
): Promise<SeedImportResult> {
  const preview = await previewSeedList(wallets, input);
  if (preview.tooMany) throw new SeedImportRefusedError(`A seed list can hold at most 200 addresses; this paste has ${preview.total}. Split it into smaller lists.`);
  if (preview.valid === 0) throw new SeedImportRefusedError("Nothing to import: the list has no valid addresses.");
  const now = (input.ingest.now ?? (() => new Date()))();
  const raws = seedToRawCandidates(input.chain, preview.slug, preview.lines, now);
  await discovery.ensureSources([{ id: seedSourceId(preview.slug), label: `Seed list: ${preview.slug}` }]);
  const stats = await ingestCandidates(wallets, discovery, raws, { ...input.ingest, actor: input.ingest.actor ?? `system:seed:${preview.slug}` });

  // Optional labels: only on an UNLABELLED wallet, so a seed list never overwrites something the user set.
  let labelsSet = 0;
  const labelled = preview.lines.filter((l) => l.status === "valid" && l.address && l.label);
  if (labelled.length) {
    const found = await wallets.lookupWallets(input.chain, labelled.map((l) => l.address!));
    for (const l of labelled) {
      const w = found.get(l.address!);
      if (w && w.status === "active" && !w.displayLabel) {
        await wallets.setLabel(w.id, l.label);
        labelsSet++;
      }
    }
  }
  return { preview, stats, labelsSet, apiCalls: 0 };
}
