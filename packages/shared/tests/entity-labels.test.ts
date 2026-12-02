import { describe, expect, it } from "vitest";
import {
  LabelChangeRefusedError,
  LabelImportRefusedError,
  exportLabelsCsv,
  exportLabelsJson,
  groupByEntity,
  labelKey,
  mergeLabelEntities,
  parseCsv,
  parseLabelImport,
  planLabelImport,
  planLabelStatusChange,
  refreshExternalLabels,
  resolveLabels,
  validateLabelRow,
  type EntityLabelRecord,
  type ExternalLabelSource,
  type LabelImportDefaults,
} from "../src/entity-labels";
import type { KnownEntity } from "../src/relationships";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const JUP = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const EVM = "0xAbCdEf0123456789aBcDeF0123456789abcdef01";
const NOW = new Date("2026-12-02T12:00:00Z");
const importDefaults: LabelImportDefaults = { chain: "solana", source: "my-file", sourceClass: "import" };
const builtin: KnownEntity = { chain: "solana", address: JUP, kind: "router", label: "Jupiter Aggregator v6", source: "builtin" };

const rec = (over: Partial<EntityLabelRecord> = {}): EntityLabelRecord => ({
  chain: "solana", address: A, category: "exchange", label: "Acme Exchange", aliases: [], entityName: null, sourceClass: "import",
  source: "my-file", sourceId: "", confidence: 0.9, observedAt: null, evidence: null, licenseNote: null, status: "active", updatedAt: NOW.toISOString(), ...over,
});

describe("CSV / JSON parsing (M11)", () => {
  it("parses quotes, doubled quotes, CRLF, BOM and newlines inside quotes", () => {
    const t = '\ufeffaddress,label\r\n' + `${A},"Acme, ""Hot"" wallet"\r\n${B},"two\nlines"\r\n`;
    expect(parseCsv(t)).toEqual([["address", "label"], [A, 'Acme, "Hot" wallet'], [B, "two\nlines"]]);
  });

  it("refuses an unterminated quote, an empty file and a CSV without address+label", () => {
    expect(() => parseCsv('address,label\n' + `${A},"oops`)).toThrow(LabelImportRefusedError);
    expect(() => parseLabelImport("   ")).toThrow(LabelImportRefusedError);
    expect(() => parseLabelImport("address,note\nx,y")).toThrow(/address and label/);
  });

  it("maps header synonyms, ignores unknown columns and reports them", () => {
    const r = parseLabelImport(`Wallet,Name,Type,Owner,Colour\n${A},Acme,exchange,Acme Inc,blue`);
    expect(r.format).toBe("csv");
    expect(r.rows[0]).toEqual({ address: A, label: "Acme", category: "exchange", entityName: "Acme Inc" });
    expect(r.ignoredColumns).toEqual(["Colour"]);
  });

  it("accepts a JSON array or { labels }, including camelCase keys from the export", () => {
    const a = parseLabelImport(JSON.stringify([{ address: A, label: "X", entityName: "E", sourceClass: "manual", status: "retracted" }]));
    expect(a.format).toBe("json");
    expect(a.rows[0]).toEqual({ address: A, label: "X", entityName: "E" });
    expect(a.ignoredColumns).toEqual(["sourceClass", "status"]);
    expect(parseLabelImport(JSON.stringify({ labels: [{ address: A, label: "X" }] })).rows).toHaveLength(1);
    expect(() => parseLabelImport('{"nope":1}')).toThrow(LabelImportRefusedError);
    expect(() => parseLabelImport("[1,")).toThrow(/could not be parsed/);
  });

  it("refuses too many rows and oversized input instead of cutting them", () => {
    const rows = Array.from({ length: 2001 }, () => ({ address: A, label: "x" }));
    expect(() => parseLabelImport(JSON.stringify(rows))).toThrow(/at most 2000/);
    expect(() => parseLabelImport("address,label\n" + "a,b\n".repeat(2001))).toThrow(/at most 2000/);
    expect(() => parseLabelImport("address,label\n" + "x".repeat(1_000_001))).toThrow(/larger than/);
  });
});

describe("row validation (M11)", () => {
  const v = (raw: Record<string, unknown>, d: LabelImportDefaults = importDefaults) => validateLabelRow(raw, d, NOW);

  it("validates the address WITH the chain and never guesses the chain", () => {
    expect(v({ address: "not-an-address", label: "x" })).toEqual({ ok: false, error: "Not a valid Solana address (base58, 32-44 chars)" });
    expect(v({ address: EVM, label: "x" }, { source: "s", sourceClass: "import" })).toEqual({ ok: false, error: "chain is missing (set a default chain for the import or add a chain column)" });
    expect(v({ address: EVM, label: "x", chain: "base" })).toMatchObject({ ok: true, record: { chain: "base", address: EVM.toLowerCase() } });
    expect(v({ address: EVM, label: "x" })).toMatchObject({ ok: false }); // an EVM address is not valid on the default Solana chain
    expect(v({ address: A, label: "x", chain: "dogechain" })).toEqual({ ok: false, error: 'unknown chain "dogechain"' });
  });

  it("defaults: unknown category -> other, confidence by source class, licence from the import", () => {
    const r = v({ address: A, label: "Acme" }, { ...importDefaults, licenseNote: "CC-BY 4.0" });
    expect(r).toMatchObject({ ok: true, record: { category: "other", confidence: 0.5, licenseNote: "CC-BY 4.0", status: "active", sourceId: "" } });
    expect(v({ address: A, label: "Acme" }, { ...importDefaults, sourceClass: "manual" })).toMatchObject({ record: { confidence: 0.8 } });
    expect(v({ address: A, label: "Acme", category: "wizard" })).toEqual({ ok: false, error: 'unknown category "wizard"' });
  });

  it("checks confidence and observed date", () => {
    expect(v({ address: A, label: "x", confidence: "85%" })).toMatchObject({ record: { confidence: 0.85 } });
    expect(v({ address: A, label: "x", confidence: 70 })).toMatchObject({ record: { confidence: 0.7 } });
    expect(v({ address: A, label: "x", confidence: 0.25 })).toMatchObject({ record: { confidence: 0.25 } });
    expect(v({ address: A, label: "x", confidence: 250 })).toMatchObject({ ok: false });
    expect(v({ address: A, label: "x", confidence: -1 })).toMatchObject({ ok: false });
    expect(v({ address: A, label: "x", confidence: "high" })).toMatchObject({ ok: false });
    expect(v({ address: A, label: "x", observedAt: "2026-11-30" })).toMatchObject({ record: { observedAt: "2026-11-30T00:00:00.000Z" } });
    expect(v({ address: A, label: "x", observedAt: "2027-06-01" })).toEqual({ ok: false, error: "observed date is in the future" });
    expect(v({ address: A, label: "x", observedAt: "someday" })).toEqual({ ok: false, error: "observed date is not a valid date" });
  });

  it("rejects over-long text and control characters instead of truncating", () => {
    expect(v({ address: A, label: "x".repeat(81) })).toMatchObject({ ok: false });
    expect(v({ address: A, label: "bad\u0007label" })).toMatchObject({ ok: false });
    expect(v({ address: A, label: "x", evidence: "e".repeat(1001) })).toMatchObject({ ok: false });
    expect(v({ address: A, label: "" })).toEqual({ ok: false, error: "label is empty" });
  });

  it("dedupes aliases and drops an alias equal to the label", () => {
    const r = v({ address: A, label: "Acme", aliases: "ACME | Acme Co; acme co ;Acme Exchange" });
    expect(r).toMatchObject({ ok: true, record: { aliases: ["Acme Co", "Acme Exchange"] } });
    expect(v({ address: A, label: "x", aliases: Array.from({ length: 11 }, (_, i) => `a${i}`).join("|") })).toMatchObject({ ok: false });
  });
});

describe("resolution and conflicts (M11)", () => {
  it("source rank beats confidence: an external 1.0 never outranks a manual 0.5", () => {
    const m = rec({ sourceClass: "manual", source: "manual", confidence: 0.5, label: "Mine", category: "individual" });
    const e = rec({ sourceClass: "external", source: "prov", confidence: 1, label: "Theirs", category: "individual" });
    const r = resolveLabels([], [e, m]).get(`solana|${A}`)!;
    expect(r.effective.label).toBe("Mine");
    expect(r.conflict).toBe(true);
    expect(r.alternatives).toHaveLength(1);
  });

  it("a builtin or registry entity always stays in effect over any label", () => {
    const e = rec({ address: JUP, sourceClass: "manual", source: "manual", confidence: 1, category: "exchange", label: "Totally an exchange" });
    const r = resolveLabels([builtin], [e]).get(`solana|${JUP}`)!;
    expect(r.effective).toMatchObject({ origin: "builtin", label: "Jupiter Aggregator v6" });
    expect(r.conflict).toBe(true);
  });

  it("agreement is not a conflict: same name, an alias, or the same entity", () => {
    const a = rec({ source: "a", label: "Acme Exchange" });
    const b = rec({ source: "b", label: "acme exchange!" });
    const c = rec({ source: "c", label: "Other Name", aliases: ["Acme Exchange"] });
    const d = rec({ source: "d", label: "Hot wallet 7", entityName: "Acme" });
    const e = rec({ source: "e", label: "Hot wallet 2", entityName: "ACME" });
    expect(resolveLabels([], [a, b, c]).get(`solana|${A}`)!.conflict).toBe(false);
    expect(resolveLabels([], [d, e]).get(`solana|${A}`)!.conflict).toBe(false);
    expect(resolveLabels([], [a, d]).get(`solana|${A}`)!.conflict).toBe(true);
  });

  it("retracted labels are ignored", () => {
    expect(resolveLabels([], [rec({ status: "retracted" })]).size).toBe(0);
  });
});

describe("projection into the known-entity index (M11)", () => {
  it("projects only confident infrastructure labels for addresses the baseline does not know", () => {
    const out = mergeLabelEntities([builtin], [rec({ address: B, label: "Acme Exchange", category: "exchange", confidence: 0.9 })]);
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual({ chain: "solana", address: B, kind: "exchange", label: "Acme Exchange", source: "label:my-file" });
  });

  it("does NOT project informational categories, low confidence, retracted labels or addresses the baseline knows", () => {
    const labels = [
      rec({ address: A, category: "individual", confidence: 1 }),
      rec({ address: B, category: "exchange", confidence: 0.4 }),
      rec({ address: JUP, category: "exchange", confidence: 1 }),
      rec({ address: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", category: "exchange", confidence: 1, status: "retracted" }),
    ];
    expect(mergeLabelEntities([builtin], labels)).toEqual([builtin]);
  });

  it("does not apply a contested address (same rank, confident, different infrastructure category)", () => {
    const x = rec({ source: "x", category: "exchange", label: "Acme" });
    const y = rec({ source: "y", category: "bridge", label: "Acme Bridge" });
    expect(resolveLabels([], [x, y]).get(`solana|${A}`)!.contested).toBe(true);
    expect(mergeLabelEntities([], [x, y])).toEqual([]);
  });
});

describe("import planning (M11)", () => {
  const plan = (rows: Record<string, unknown>[], existing: EntityLabelRecord[] = [], baseline: KnownEntity[] = []) =>
    planLabelImport({ rows, existing, baseline, defaults: importDefaults, actor: "user", now: NOW });

  it("creates, reports rejected rows with row numbers and rejects duplicates inside the file", () => {
    const p = plan([{ address: A, label: "Acme", category: "exchange" }, { address: "bad", label: "x" }, { address: A, label: "Acme again" }]);
    expect(p.total).toBe(3);
    expect(p.created).toHaveLength(1);
    expect(p.rejected).toEqual([
      { row: 2, message: "Not a valid Solana address (base58, 32-44 chars)" },
      { row: 3, message: "duplicate of row 1 (same address, source and source id)" },
    ]);
    expect(p.history).toHaveLength(1);
    expect(p.history[0]).toMatchObject({ action: "created", actor: "user", before: null, source: "my-file" });
  });

  it("is idempotent: the same file imported twice changes nothing the second time", () => {
    const rows = [{ address: A, label: "Acme", category: "exchange", confidence: 0.9 }];
    const first = plan(rows);
    const second = plan(rows, first.records);
    expect(second.unchanged).toBe(1);
    expect(second.records).toHaveLength(0);
    expect(second.history).toHaveLength(0);
  });

  it("updates a changed label with a before/after history entry", () => {
    const first = plan([{ address: A, label: "Acme", category: "exchange" }]);
    const p = plan([{ address: A, label: "Acme Global", category: "exchange" }], first.records);
    expect(p.updated).toHaveLength(1);
    expect(p.history[0]).toMatchObject({ action: "updated", before: { label: "Acme" }, after: { label: "Acme Global" } });
  });

  it("never re-activates a label a person retracted, and an import cannot raise its own source class", () => {
    const retracted = rec({ status: "retracted" });
    const p1 = plan([{ address: A, label: "Acme Exchange", category: "exchange", confidence: 0.9 }], [retracted]);
    expect(p1.records).toHaveLength(0);
    expect(p1.rejected[0]!.message).toMatch(/retracted by a person/);
    const manual = rec({ sourceClass: "manual", confidence: 0.5 });
    const p2 = plan([{ address: A, label: "Acme Exchange", category: "exchange", confidence: 0.9 }], [manual]);
    expect(p2.updated[0]!.sourceClass).toBe("manual");
  });

  it("stores a label that conflicts with a stronger entity but holds it back (audit trail, nothing overwritten)", () => {
    const p = plan([{ address: JUP, label: "Some exchange", category: "exchange", confidence: 1 }], [], [builtin]);
    expect(p.created).toHaveLength(1);
    expect(p.heldBack).toBe(1);
    expect(p.conflicts[0]).toMatchObject({ address: JUP, effectiveLabel: "Jupiter Aggregator v6", effectiveSource: "builtin", heldBack: true });
    expect(mergeLabelEntities([builtin], p.records)).toEqual([builtin]);
  });

  it("refuses more rows than the limit", () => {
    expect(() => planLabelImport({ rows: [{}, {}, {}], existing: [], baseline: [], defaults: importDefaults, actor: "user", now: NOW, maxRows: 2 })).toThrow(LabelImportRefusedError);
  });
});

describe("retract / restore (M11)", () => {
  it("needs a user actor and a note of at least 10 characters, and records before/after", () => {
    const r = rec();
    expect(() => planLabelStatusChange(r, "retracted", { actor: "system", note: "long enough note", now: NOW })).toThrow(LabelChangeRefusedError);
    expect(() => planLabelStatusChange(r, "retracted", { actor: "user", note: "short", now: NOW })).toThrow(/at least 10/);
    expect(() => planLabelStatusChange(r, "active", { actor: "user", note: "long enough note", now: NOW })).toThrow(/already active/);
    const out = planLabelStatusChange(r, "retracted", { actor: "user:me", note: "source later withdrew this label", now: NOW });
    expect(out.record.status).toBe("retracted");
    expect(out.history).toMatchObject({ action: "retracted", actor: "user:me", before: { status: "active" }, after: { status: "retracted" } });
    expect(planLabelStatusChange(out.record, "active", { actor: "user", note: "retraction was a mistake", now: NOW }).history.action).toBe("restored");
  });
});

describe("optional external sources (M11)", () => {
  const base = { chain: "solana" as const, addresses: [A], existing: [] as EntityLabelRecord[], baseline: [] as KnownEntity[], actor: "system:refresh", now: NOW };

  it("no adapter configured is a skip, not an error", async () => {
    const r = await refreshExternalLabels({ ...base, sources: [] });
    expect(r.skipped).toMatch(/No external label source is configured/);
    expect(r.perSource).toEqual([]);
  });

  it("a failing adapter is isolated; a working one is stored with class external", async () => {
    const bad: ExternalLabelSource = { id: "bad", description: "x", fetchLabels: async () => { throw new Error("HTTP 403 forbidden"); } };
    const good: ExternalLabelSource = { id: "good", description: "x", licenseNote: "Internal use only", fetchLabels: async () => [{ address: A, label: "Acme", category: "exchange" }] };
    const r = await refreshExternalLabels({ ...base, sources: [bad, good] });
    expect(r.perSource[0]).toEqual({ id: "bad", status: "error", message: "HTTP 403 forbidden" });
    expect(r.perSource[1]!.status).toBe("ok");
    expect(r.perSource[1]!.plan!.created[0]).toMatchObject({ sourceClass: "external", source: "good", licenseNote: "Internal use only", confidence: 0.5 });
  });
});

describe("export and round trip (M11)", () => {
  it("guards spreadsheet formulas in CSV and the import removes the guard again", () => {
    const evil = rec({ label: '=HYPERLINK("http://x")', evidence: "+1 note, with comma" });
    const csv = exportLabelsCsv([evil]);
    expect(csv.split("\r\n")[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    const parsed = parseLabelImport(csv);
    expect(parsed.ignoredColumns).toEqual(["source_class", "source", "status", "updated_at"]);
    const back = validateLabelRow(parsed.rows[0]!, importDefaults, NOW);
    expect(back).toMatchObject({ ok: true, record: { label: '=HYPERLINK("http://x")', evidence: "+1 note, with comma" } });
  });

  it("round-trips CSV and JSON exports without losing provenance fields", () => {
    const r = rec({ aliases: ["Acme Co"], entityName: "Acme", observedAt: "2026-11-01T00:00:00.000Z", evidence: "https://example.com/e", licenseNote: "CC-BY", confidence: 0.75, sourceId: "ref-9" });
    for (const text of [exportLabelsCsv([r]), exportLabelsJson([r])]) {
      const p = parseLabelImport(text);
      const v = validateLabelRow(p.rows[0]!, { ...importDefaults, source: "my-file" }, NOW);
      expect(v).toMatchObject({ ok: true, record: { label: r.label, aliases: ["Acme Co"], entityName: "Acme", observedAt: r.observedAt, evidence: r.evidence, licenseNote: "CC-BY", confidence: 0.75, sourceId: "ref-9" } });
    }
  });
});

describe("entity-linked wallets (M11)", () => {
  it("groups addresses a source linked to the same entity (a claim, not proof of control)", () => {
    const labels = [rec({ address: A, entityName: "Acme", label: "Hot 1" }), rec({ address: B, entityName: "ACME", label: "Hot 2" }), rec({ address: JUP, entityName: "Other" })];
    const groups = groupByEntity(resolveLabels([], labels));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.addresses.sort()).toEqual([A, B].sort());
    expect(labelKey(labels[0]!)).toBe(`solana|${A}|my-file|`);
  });
});
