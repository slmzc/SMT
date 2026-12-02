import { describe, expect, it } from "vitest";
import { MemoryWalletRepository } from "../src/memory-repository";
import { isEntityLabelRepository, planLabelImport, planLabelStatusChange, type EntityLabelRecord } from "../src/entity-labels";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const JUP = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const NOW = new Date("2026-12-02T12:00:00Z");

async function importRows(repo: MemoryWalletRepository, rows: Record<string, unknown>[], source = "file-1") {
  const baseline = (await repo.listKnownEntities("solana")).filter((e) => !e.source.startsWith("label:"));
  const plan = planLabelImport({ rows, existing: await repo.listEntityLabels({ includeRetracted: true }), baseline, defaults: { chain: "solana", source, sourceClass: "import" }, actor: "user", now: NOW });
  await repo.applyLabelChanges({ records: plan.records, history: plan.history });
  return plan;
}

describe("entity labels in the memory repository (M11)", () => {
  it("implements the label repository contract", () => {
    expect(isEntityLabelRepository(new MemoryWalletRepository())).toBe(true);
    expect(isEntityLabelRepository({})).toBe(false);
  });

  it("a confident infrastructure label becomes a known entity; informational and low-confidence labels do not", async () => {
    const repo = new MemoryWalletRepository(() => NOW);
    await importRows(repo, [
      { address: A, label: "Acme Exchange", category: "exchange", confidence: 0.9 },
      { address: B, label: "Some fund", category: "fund", confidence: 1 },
    ]);
    const known = await repo.listKnownEntities("solana");
    expect(known.find((e) => e.address === A)).toEqual({ chain: "solana", address: A, kind: "exchange", label: "Acme Exchange", source: "label:file-1" });
    expect(known.find((e) => e.address === B)).toBe(undefined);
  });

  it("never overrides a builtin entity, and keeps the conflicting label with its history", async () => {
    const repo = new MemoryWalletRepository(() => NOW);
    const plan = await importRows(repo, [{ address: JUP, label: "Fake exchange", category: "exchange", confidence: 1 }]);
    expect(plan.heldBack).toBe(1);
    const known = await repo.listKnownEntities("solana");
    expect(known.find((e) => e.address === JUP)).toMatchObject({ label: "Jupiter Aggregator v6", source: "builtin" });
    expect(await repo.listEntityLabels({ address: JUP })).toHaveLength(1);
    expect(await repo.listLabelHistory({ address: JUP })).toHaveLength(1);
  });

  it("retracting a label removes its effect but keeps the row and the audit entry", async () => {
    const repo = new MemoryWalletRepository(() => NOW);
    await importRows(repo, [{ address: A, label: "Acme Exchange", category: "exchange", confidence: 0.9 }]);
    const [label] = (await repo.listEntityLabels()) as [EntityLabelRecord];
    const change = planLabelStatusChange(label, "retracted", { actor: "user", note: "source withdrew the label", now: NOW });
    await repo.applyLabelChanges({ records: [change.record], history: [change.history] });
    expect((await repo.listKnownEntities("solana")).find((e) => e.address === A)).toBe(undefined);
    expect(await repo.listEntityLabels()).toHaveLength(0); // active only by default
    expect(await repo.listEntityLabels({ includeRetracted: true })).toHaveLength(1);
    const history = await repo.listLabelHistory({ address: A });
    expect(history.map((h) => h.action)).toEqual(["retracted", "created"]); // newest first
    // A later import of the same file does not bring it back.
    const again = await importRows(repo, [{ address: A, label: "Acme Exchange", category: "exchange", confidence: 0.9 }]);
    expect(again.records).toHaveLength(0);
    expect(again.rejected).toHaveLength(1);
  });

  it("returns copies, so callers cannot change stored labels", async () => {
    const repo = new MemoryWalletRepository(() => NOW);
    await importRows(repo, [{ address: A, label: "Acme Exchange", category: "exchange" }]);
    const [l] = await repo.listEntityLabels();
    l!.label = "tampered";
    expect((await repo.listEntityLabels())[0]!.label).toBe("Acme Exchange");
  });
});
