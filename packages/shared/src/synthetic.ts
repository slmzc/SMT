import { MemoryWalletRepository } from "./memory-repository";
import type { Chain } from "./types";
import { SOL_MINT, USDC_MINT, type Trade } from "./analytics";
import { canonicalEnds, finalizeEdge, type EvidenceRecord, type RelationshipEdge } from "./relationships";

/**
 * SYNTHETIC DEMO DATA — every record created here has isSynthetic=true and the UI
 * must label it as such. These addresses are generated, not real wallets.
 */
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function fakeSolana(r: () => number) {
  let out = "";
  for (let i = 0; i < 44; i++) out += B58[Math.floor(r() * B58.length)];
  return out;
}
function fakeEvm(r: () => number) {
  let out = "0x";
  for (let i = 0; i < 40; i++) out += "0123456789abcdef"[Math.floor(r() * 16)];
  return out;
}

const SOURCES: Array<[string, string]> = [
  ["synthetic:early-buyers", "Early buyer of a synthetic token (demo)"],
  ["synthetic:top-traders", "Top trader in synthetic leaderboard (demo)"],
  ["synthetic:large-holder", "Large holder in synthetic token (demo)"],
  ["synthetic:seed-list", "Included in synthetic seed list (demo)"],
];
const TAGS = ["early-entry", "swing", "high-activity", "concentrated", "new", "needs-review"];

export const SYNTHETIC_COUNT = 48;

export async function seedSynthetic(repo: MemoryWalletRepository, count = SYNTHETIC_COUNT) {
  const r = rng(20261128);
  const base = Date.UTC(2026, 10, 1);
  for (let i = 0; i < count; i++) {
    const chain: Chain = i % 9 === 0 ? "base" : i % 13 === 0 ? "ethereum" : "solana";
    const address = chain === "solana" ? fakeSolana(r) : fakeEvm(r);
    const firstSeen = new Date(base + Math.floor(r() * 25 * 86400000));
    const nSources = 1 + Math.floor(r() * 3);
    let walletId = "";
    for (let s = 0; s < nSources; s++) {
      const [source, reason] = SOURCES[Math.floor(r() * SOURCES.length)]!;
      const res = await repo.ingestDiscovery({
        chain,
        address,
        source,
        reason,
        dedupeKey: `synthetic-${i}-${s}`,
        seenAt: new Date(firstSeen.getTime() + s * 86400000 * Math.floor(1 + r() * 3)).toISOString(),
        isSynthetic: true,
      });
      walletId = res.walletId;
    }
    repo.addAutoTag(walletId, TAGS[Math.floor(r() * TAGS.length)]!);
    repo.addAutoTag(walletId, "synthetic");
    if (r() < 0.8) {
      // Two historical score snapshots with a clearly synthetic version label.
      for (let k = 0; k < 2; k++) {
        const score = Math.round(35 + r() * 60);
        await repo.recordScore(walletId, {
          scoreVersion: "synthetic-demo-0",
          score,
          confidence: Math.round((0.25 + r() * 0.7) * 100) / 100,
          risk: Math.round(r() * 80),
          components: {},
          explanation: "Synthetic demo value. The real scoring engine arrives in milestone M5.",
          calculatedAt: new Date(base + (20 + k * 5) * 86400000).toISOString(),
        });
      }
      await repo.recordMetricsSnapshot(walletId, {
        capturedAt: new Date(base + 28 * 86400000).toISOString(),
        source: "synthetic",
        metrics: { tradesObserved: Math.floor(r() * 400), activeDays: Math.floor(r() * 60), label: "synthetic" },
        coverage: { historyComplete: false, note: "Synthetic demo snapshot — not real chain data." },
      });
    }
    if (chain === "solana" && i % 3 === 0) {
      await repo.upsertTrades(walletId, syntheticTrades(r, i, base));
    }
    if (i % 7 === 0) await repo.setFlags(walletId, { isWatchlisted: true });
    if (i % 11 === 0) await repo.setFlags(walletId, { isMonitored: true });
    if (i % 17 === 0) await repo.setStatus(walletId, "archived", "Synthetic archived example");
    if (i % 19 === 0) await repo.setStatus(walletId, "excluded", "Synthetic excluded example (e.g. exchange-like)");
  }
  await seedSyntheticRelationships(repo, r, base);
  repo.audit.length = 0; // seeding is not user activity
}

/** Synthetic trades: signatures are prefixed "synthetic-" so the UI never links them to a real explorer. */
function syntheticTrades(r: () => number, walletIdx: number, base: number): Trade[] {
  const out: Trade[] = [];
  const tokens = 3 + Math.floor(r() * 5);
  for (let t = 0; t < tokens; t++) {
    let mint = "";
    for (let c = 0; c < 44; c++) mint += B58[Math.floor(r() * B58.length)];
    const buyAt = base + (2 + Math.floor(r() * 20)) * 86_400_000;
    const qty = Math.round(1000 + r() * 90_000);
    const cost = Math.round((0.2 + r() * 4) * 100) / 100;
    out.push({ signature: `synthetic-${walletIdx}-${t}-b`, blockTime: new Date(buyAt).toISOString(), source: "SYNTHETIC", side: "buy", tokenMint: mint, tokenAmount: qty, quoteMint: SOL_MINT, quoteAmount: cost, quoteKind: "SOL" });
    if (r() < 0.75) {
      const sellAt = buyAt + Math.floor(1 + r() * 96) * 3_600_000;
      const mult = 0.3 + r() * 3;
      const viaUsd = r() < 0.2;
      out.push({
        signature: `synthetic-${walletIdx}-${t}-s`, blockTime: new Date(sellAt).toISOString(), source: "SYNTHETIC", side: "sell",
        tokenMint: mint, tokenAmount: qty, quoteMint: viaUsd ? USDC_MINT : SOL_MINT,
        quoteAmount: Math.round(cost * mult * (viaUsd ? 150 : 1) * 100) / 100, quoteKind: viaUsd ? "USD" : "SOL",
      });
    }
  }
  return out;
}

/**
 * SYNTHETIC relationships between synthetic wallets so the Relationship Explorer can be evaluated without a provider.
 * Every edge has isSynthetic=true and "synthetic-" transaction references (the UI never links those to an explorer).
 */
async function seedSyntheticRelationships(repo: MemoryWalletRepository, r: () => number, base: number) {
  const page = await repo.listWallets({ chain: "solana", status: "active", sort: "address", pageSize: 100 });
  const w = page.items.filter((x) => x.isSynthetic).slice(0, 5).map((x) => x.address);
  if (w.length < 4) return;
  const funder = fakeSolana(r);
  const hub = fakeSolana(r);
  const shared = fakeSolana(r);
  await repo.upsertKnownEntity({ chain: "solana", address: hub, kind: "exchange", label: "Synthetic Exchange (demo)", source: "synthetic" }, "seed");
  let n = 0;
  const day = (d: number) => new Date(base + d * 86_400_000).toISOString();
  const ev = (d: number, sol: number, extra: Partial<EvidenceRecord> = {}): EvidenceRecord => ({
    signature: `synthetic-rel-${n++}`, blockTime: day(d), asset: SOL_MINT, amount: sol, direction: "forward", note: "", ...extra,
  });
  const edges: RelationshipEdge[] = [];
  const add = (e: RelationshipEdge) => edges.push(e);
  const mk = (from: string, to: string, type: RelationshipEdge["type"], evidence: EvidenceRecord[], infra = false) =>
    finalizeEdge({ chain: "solana", from, to, type, isSynthetic: true }, evidence, { viaInfrastructure: infra });
  add(mk(funder, w[0]!, "funding", [ev(2, 3.2)]));
  add(mk(w[0]!, w[1]!, "transfer", [ev(5, 0.8), ev(9, 0.5), ev(14, 1.2), ev(20, 0.4)]));
  add(mk(w[1]!, w[0]!, "transfer", [ev(22, 0.3)]));
  add(mk(w[0]!, hub, "transfer", [ev(6, 4), ev(12, 2), ev(18, 3)], true));
  const [a, b] = canonicalEnds("shared_counterparty", w[1]!, w[2]!);
  add(mk(a, b, "shared_counterparty", [ev(7, 1.1, { direction: "from_leg", note: shared }), ev(11, 0.9, { direction: "to_leg", note: shared })]));
  const [c, d] = canonicalEnds("shared_token", w[0]!, w[3]!);
  add(mk(c, d, "shared_token", [
    ev(8, 1000, { direction: "from_leg", asset: "SyntheticMintAAAA", note: "SyntheticMintAAAA" }),
    ev(10, 250, { direction: "to_leg", asset: "SyntheticMintAAAA", note: "SyntheticMintAAAA" }),
    ev(9, 400, { direction: "from_leg", asset: "SyntheticMintBBBB", note: "SyntheticMintBBBB" }),
    ev(13, 90, { direction: "to_leg", asset: "SyntheticMintBBBB", note: "SyntheticMintBBBB" }),
  ]));
  await repo.upsertRelationships(edges);
}
