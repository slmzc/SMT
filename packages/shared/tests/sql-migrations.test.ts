import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CANDIDATE_STATUSES, canTransition } from "../src";

const dir = join(__dirname, "../../../supabase/migrations");
const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
let db: PGlite;

async function ingest(source: string, dedupe: string, seen: string, address = A, chain = "solana") {
  const r = await db.query<{ out_wallet_id: string; out_wallet_created: boolean; out_event_added: boolean; out_status: string }>(
    "select * from ingest_discovery($1,$2,$3,$4,$5,$6::timestamptz)",
    [chain, address, source, "reason", dedupe, seen],
  );
  return r.rows[0]!;
}

beforeAll(async () => {
  db = new PGlite();
  // Stub Supabase roles so the RLS migration can be applied verbatim.
  await db.exec("create role anon; create role authenticated; create role service_role;");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(dir, f), "utf8"));
  }
});

describe("SQL migrations", () => {
  it("apply cleanly and create the M1 tables", async () => {
    const r = await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema='public'");
    const names = r.rows.map((x) => x.table_name);
    for (const t of ["wallets", "wallet_tags", "wallet_scores", "wallet_metrics_snapshots", "discovery_events", "user_notes", "audit_log", "known_entities", "wallet_overview"]) {
      expect(names).toContain(t);
    }
  });

  it("ingest_discovery dedupes wallets, merges provenance and is idempotent", async () => {
    const r1 = await ingest("src-a", "k1", "2026-11-10T00:00:00Z");
    const r2 = await ingest("src-b", "k1", "2026-11-05T00:00:00Z");
    const r3 = await ingest("src-b", "k1", "2026-11-05T00:00:00Z"); // repeat
    expect(r1.out_wallet_created).toBe(true);
    expect(r2.out_wallet_created).toBe(false);
    expect(r2.out_wallet_id).toBe(r1.out_wallet_id);
    expect([r1.out_event_added, r2.out_event_added, r3.out_event_added]).toEqual([true, true, false]);
    const w = await db.query<{ n: number; first_seen_at: Date }>("select count(*)::int n, min(first_seen_at) first_seen_at from wallets");
    expect(w.rows[0]!.n).toBe(1);
    expect(w.rows[0]!.first_seen_at.toISOString()).toBe("2026-11-05T00:00:00.000Z");
    const e = await db.query<{ n: number }>("select count(*)::int n from discovery_events");
    expect(e.rows[0]!.n).toBe(2);
  });

  it("never reactivates archived/excluded wallets on ingestion", async () => {
    const other = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
    const id = (await ingest("src-a", "k9", "2026-11-11T00:00:00Z", other)).out_wallet_id;
    await db.query("update wallets set status='excluded' where id=$1", [id]);
    const again = await ingest("manual", "k10", "2026-11-12T00:00:00Z", other);
    expect(again.out_status).toBe("excluded");
  });

  it("enforces lower-case EVM addresses and chain context", async () => {
    await expect(
      db.query("insert into wallets (chain,address,first_seen_at,last_seen_at) values ('base',$1,now(),now())", ["0xABCDEF0123456789abcdef0123456789ABCDEF01"]),
    ).rejects.toThrow();
    const evm = "0xabcdef0123456789abcdef0123456789abcdef01";
    const a = await ingest("s", "k", "2026-11-10T00:00:00Z", evm, "base");
    const b = await ingest("s", "k", "2026-11-10T00:00:00Z", evm, "ethereum");
    expect(a.out_wallet_id).not.toBe(b.out_wallet_id);
  });

  it("wallet_overview exposes latest score separately from confidence and risk", async () => {
    const id = (await ingest("src-a", "k1", "2026-11-10T00:00:00Z")).out_wallet_id;
    await db.query("insert into wallet_scores (wallet_id,score_version,score,confidence,risk,calculated_at) values ($1,'v1',50,0.4,30,'2026-11-01'),($1,'v2',70,0.8,20,'2026-11-10')", [id]);
    await db.query("insert into wallet_tags (wallet_id,tag) values ($1,'alpha')", [id]);
    const r = await db.query<{ latest_score: string; latest_confidence: string; latest_risk: string; latest_score_version: string; tags: string[]; discovery_count: number }>(
      "select * from wallet_overview where id=$1",
      [id],
    );
    expect(r.rows[0]).toMatchObject({ latest_score_version: "v2", tags: ["alpha"], discovery_count: 2 });
    expect(Number(r.rows[0]!.latest_score)).toBe(70);
    expect(Number(r.rows[0]!.latest_confidence)).toBe(0.8);
    expect(Number(r.rows[0]!.latest_risk)).toBe(20);
  });

  it("wallet_trades enforces uniqueness, positive amounts and valid enums", async () => {
    const id = (await ingest("src-a", "k1", "2026-11-10T00:00:00Z")).out_wallet_id;
    const ins = (sig: string, amt: number, kind = "SOL", side = "buy") =>
      db.query(
        "insert into wallet_trades (wallet_id,signature,block_time,side,token_mint,token_amount,quote_mint,quote_amount,quote_kind) values ($1,$2,now(),$3,'M',$4,'Q',1,$5)",
        [id, sig, side, amt, kind],
      );
    await ins("sigX", 5);
    await expect(ins("sigX", 5)).rejects.toThrow(); // duplicate
    await expect(ins("sigY", 0)).rejects.toThrow(); // non-positive
    await expect(ins("sigZ", 1, "BTC")).rejects.toThrow(); // bad quote kind
    await expect(ins("sigW", 1, "SOL", "hold")).rejects.toThrow(); // bad side
    await ins("sigX", 5, "SOL", "sell"); // same signature, other side is allowed
  });

  it("rejects out-of-range scores", async () => {
    const id = (await ingest("src-a", "k1", "2026-11-10T00:00:00Z")).out_wallet_id;
    await expect(db.query("insert into wallet_scores (wallet_id,score_version,score,confidence,risk) values ($1,'v',101,0.5,1)", [id])).rejects.toThrow();
    await expect(db.query("insert into wallet_scores (wallet_id,score_version,score,confidence,risk) values ($1,'v',50,1.5,1)", [id])).rejects.toThrow();
  });
});

describe("SQL migration 0004 (M3 relationships)", () => {
  const A1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  const B1 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
  const rel = async (type = "transfer", from = A1, to = B1, count = 1) =>
    (await db.query<{ id: string }>(
      "insert into wallet_relationships (chain, from_address, to_address, rel_type, directed, first_seen, last_seen, evidence_count, distinct_days, confidence, basis) values ('solana',$1,$2,$3,true,now(),now(),$4,1,0.3,'observed') returning id",
      [from, to, type, count],
    )).rows[0]!.id;

  it("creates the M3 tables", async () => {
    const r = await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema='public'");
    const names = r.rows.map((x) => x.table_name);
    for (const t of ["wallet_relationships", "relationship_evidence", "trace_runs", "provider_usage"]) expect(names).toContain(t);
  });

  it("keeps one edge per (chain, from, to, type)", async () => {
    await rel("transfer");
    await expect(rel("transfer")).rejects.toThrow();
    await expect(rel("funding")).resolves.toBeTruthy(); // different type is a different edge
  });

  it("rejects edges with zero evidence, self-edges and out-of-range confidence", async () => {
    await expect(rel("transfer", B1, A1, 0)).rejects.toThrow();
    await expect(rel("transfer", A1, A1)).rejects.toThrow();
    await expect(db.query("update wallet_relationships set confidence = 1.5")).rejects.toThrow();
  });

  it("evidence is idempotent per (edge, signature, asset, direction, note) and cascades on delete", async () => {
    const id = await rel("shared_token", A1, B1);
    const ins = () => db.query("insert into relationship_evidence (relationship_id, signature, block_time, asset, amount, direction, note) values ($1,'sig1',now(),'MintX',5,'from_leg','MintX')", [id]);
    await ins();
    await expect(ins()).rejects.toThrow();
    await expect(db.query("insert into relationship_evidence (relationship_id, signature, block_time, asset, amount, direction) values ($1,'sig2',now(),'SOL',1,'sideways')", [id])).rejects.toThrow();
    await db.query("delete from wallet_relationships where id=$1", [id]);
    const left = await db.query<{ n: number }>("select count(*)::int n from relationship_evidence where relationship_id=$1", [id]);
    expect(left.rows[0]!.n).toBe(0);
  });

  it("add_provider_usage increments atomically per provider and day", async () => {
    const one = await db.query<{ add_provider_usage: number }>("select add_provider_usage('helius','2026-11-29',3)");
    const two = await db.query<{ add_provider_usage: number }>("select add_provider_usage('helius','2026-11-29',4)");
    const other = await db.query<{ add_provider_usage: number }>("select add_provider_usage('helius','2026-11-30',1)");
    expect([one.rows[0]!.add_provider_usage, two.rows[0]!.add_provider_usage, other.rows[0]!.add_provider_usage]).toEqual([3, 7, 1]);
    const neg = await db.query<{ add_provider_usage: number }>("select add_provider_usage('helius','2026-11-29',-50)");
    expect(neg.rows[0]!.add_provider_usage).toBe(7); // negative values never reduce usage
  });

  it("trace_runs only accepts known statuses and is tied to a wallet", async () => {
    const w = (await ingest("src-trace", "k-trace", "2026-11-12T00:00:00Z", "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG")).out_wallet_id;
    const q = (status: string) =>
      db.query("insert into trace_runs (wallet_id, chain, root_address, started_at, finished_at, status) values ($1,'solana','x',now(),now(),$2)", [w, status]);
    await expect(q("complete")).resolves.toBeTruthy();
    await expect(q("weird")).rejects.toThrow();
  });
});

describe("SQL migration 0005 (M4.1 discovery core)", () => {
  const W = "6bTmXn3c2vQ5oE8yLr4uHq9sAj7dKf1wZp2GxCiN8VtM";
  const walletId = async (addr = W) => (await ingest("src-m4", `k-${addr}`, "2026-11-20T00:00:00Z", addr)).out_wallet_id;
  const newCandidate = async (wid: string, code = "seed_list") =>
    (await db.query<{ out_candidate_id: string; out_created: boolean }>(
      "select * from create_candidate($1,$2,'reason',10,'prio-1','{}'::jsonb,'user','2026-11-20T00:00:00Z')",
      [wid, code],
    )).rows[0]!;
  const transition = (id: string, to: string, code: string | null = null, actor = "system:test", expected: string | null = null) =>
    db.query("select * from transition_candidate($1,$2,$3,$4,$5,$6)", [id, to, code, null, actor, expected]);

  it("creates the M4.1 tables and keeps wallet_overview working with candidate_status appended", async () => {
    const r = await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema='public'");
    const names = r.rows.map((x) => x.table_name);
    for (const t of ["discovery_candidates", "candidate_status_history", "discovery_rejections", "discovery_targets"]) expect(names).toContain(t);
    const cols = await db.query<{ column_name: string }>("select column_name from information_schema.columns where table_name='wallet_overview' order by ordinal_position");
    const list = cols.rows.map((c) => c.column_name);
    expect(list[list.length - 1]).toBe("candidate_status");
    expect(list).toContain("latest_scored_at"); // M1 columns still there, in their old positions
    expect(list.indexOf("tags")).toBeLessThan(list.indexOf("latest_score_id"));
  });

  it("D1: create_candidate is idempotent per wallet and writes the creation history row once", async () => {
    const wid = await walletId();
    const a = await newCandidate(wid);
    const b = await newCandidate(wid, "top_trader");
    expect([a.out_created, b.out_created]).toEqual([true, false]);
    expect(b.out_candidate_id).toBe(a.out_candidate_id);
    const n = await db.query<{ n: number }>("select count(*)::int n from discovery_candidates where wallet_id=$1", [wid]);
    expect(n.rows[0]!.n).toBe(1);
    const h = await db.query<{ from_status: string | null; to_status: string }>("select from_status, to_status from candidate_status_history where candidate_id=$1", [a.out_candidate_id]);
    expect(h.rows).toEqual([{ from_status: null, to_status: "new" }]);
    await expect(db.query("insert into discovery_candidates (wallet_id) values ($1)", [wid])).rejects.toThrow(); // DB unique
  });

  it("wallet_overview exposes the candidate status of a wallet (null when it has none)", async () => {
    const wid = await walletId("7cUnYo4d3wR6pF9zMs5vIr0tBk8eLg2xAq3HyDjO9WuN");
    const before = await db.query<{ candidate_status: string | null }>("select candidate_status from wallet_overview where id=$1", [wid]);
    expect(before.rows[0]!.candidate_status).toBeNull();
    const c = await newCandidate(wid);
    await transition(c.out_candidate_id, "queued");
    const after = await db.query<{ candidate_status: string | null }>("select candidate_status from wallet_overview where id=$1", [wid]);
    expect(after.rows[0]!.candidate_status).toBe("queued");
  });

  it("D8 filter shape: candidate_status is null for wallets without a candidate and 'rejected' after rejection", async () => {
    const withC = await walletId("2aTmXn3c2vQ5oE8yLr4uHq9sAj7dKf1wZp2GxCiN8VtM");
    const without = await walletId("9eWpAq6f5yT8rH1bOu7xKt2vDm0gNi4zCs5JaFlQ1YwP");
    const c = await newCandidate(withC);
    await transition(c.out_candidate_id, "rejected", "manual");
    const hidden = await db.query<{ id: string }>("select id from wallet_overview where id = any($1) and candidate_status is distinct from 'rejected'", [[withC, without]]);
    expect(hidden.rows.map((r) => r.id)).toEqual([without]);
    const only = await db.query<{ id: string }>("select id from wallet_overview where id = any($1) and candidate_status = 'rejected'", [[withC, without]]);
    expect(only.rows.map((r) => r.id)).toEqual([withC]);
    const none = await db.query<{ id: string }>("select id from wallet_overview where id = any($1) and candidate_status is null", [[withC, without]]);
    expect(none.rows.map((r) => r.id)).toEqual([without]);
  });

  it("candidate_transition_allowed matches canTransition for all 36 pairs", async () => {
    for (const from of CANDIDATE_STATUSES) {
      for (const to of CANDIDATE_STATUSES) {
        const r = await db.query<{ ok: boolean }>("select candidate_transition_allowed($1,$2) as ok", [from, to]);
        expect([from, to, r.rows[0]!.ok]).toEqual([from, to, canTransition(from, to)]);
      }
    }
  });

  it("transition_candidate updates the row, writes one history row and rejects disallowed moves", async () => {
    const wid = await walletId("8dVoZp5e4xS7qG0aNt6wJs1uCl9fMh3yBr4IzEkP0XvO");
    const c = (await newCandidate(wid)).out_candidate_id;
    await transition(c, "queued");
    await expect(transition(c, "qualified")).rejects.toThrow(/invalid_transition/);
    await expect(transition(c, "rejected")).rejects.toThrow(/reason_code_required/);
    await expect(transition(c, "investigating", null, "system:test", "new")).rejects.toThrow(/status_conflict/);
    await expect(transition("00000000-0000-0000-0000-000000000000", "queued")).rejects.toThrow(/candidate_not_found/);
    await transition(c, "rejected", "retry_exhausted");
    const row = await db.query<{ status: string; reason_code: string }>("select status, reason_code from discovery_candidates where id=$1", [c]);
    expect(row.rows[0]).toEqual({ status: "rejected", reason_code: "retry_exhausted" });
    const h = await db.query<{ from_status: string | null; to_status: string }>("select from_status, to_status from candidate_status_history where candidate_id=$1 order by id", [c]);
    expect(h.rows.map((x) => `${x.from_status}>${x.to_status}`)).toEqual(["null>new", "new>queued", "queued>rejected"]);
  });

  it("a rejected row without a reason code is blocked by the table constraint itself", async () => {
    const wid = await walletId("9eWpAq6f5yT8rH1bOu7xKt2vDm0gNi4zCs5JaFlQ1YwP");
    const c = (await newCandidate(wid)).out_candidate_id;
    await expect(db.query("update discovery_candidates set status='rejected', reason_code=null where id=$1", [c])).rejects.toThrow();
    await expect(db.query("update discovery_candidates set status='bogus' where id=$1", [c])).rejects.toThrow();
    await expect(db.query("update discovery_candidates set priority=101 where id=$1", [c])).rejects.toThrow();
    await expect(db.query("update discovery_candidates set attempts=-1 where id=$1", [c])).rejects.toThrow();
  });

  it("deleting a wallet cascades to its candidate and history; unknown wallet is refused", async () => {
    const wid = await walletId("AfXqBr7g6zU9sI2cPv8yLu3wEn1hOj5aDt6KbGmR2ZxQ");
    const c = (await newCandidate(wid)).out_candidate_id;
    await db.query("delete from wallets where id=$1", [wid]);
    const left = await db.query<{ n: number }>("select (select count(*) from discovery_candidates where id=$1)::int + (select count(*) from candidate_status_history where candidate_id=$1)::int n", [c]);
    expect(left.rows[0]!.n).toBe(0);
    await expect(newCandidate("00000000-0000-0000-0000-000000000000")).rejects.toThrow();
  });

  it("discovery_rejections stores pre-wallet rejections; discovery_targets is unique per (chain, mint)", async () => {
    await db.query("insert into discovery_rejections (chain, raw_address, source, reason_code, reason, seen_at) values ('solana','junk','seed:x','invalid_address','bad',now())");
    await expect(db.query("insert into discovery_rejections (chain, raw_address, source, reason_code, seen_at) values ('solana',$1,'seed:x','invalid_address',now())", ["x".repeat(201)])).rejects.toThrow();
    await expect(db.query("insert into discovery_rejections (chain, raw_address, source, reason_code, seen_at) values ('dogecoin','a','s','c',now())")).rejects.toThrow();
    const MINT = "So11111111111111111111111111111111111111112";
    await db.query("insert into discovery_targets (chain, mint) values ('solana',$1)", [MINT]);
    await expect(db.query("insert into discovery_targets (chain, mint) values ('solana',$1)", [MINT])).rejects.toThrow();
    await expect(db.query("insert into discovery_targets (chain, mint) values ('solana','short')")).rejects.toThrow();
  });

  it("new tables are deny-by-default (RLS on, no anon/authenticated grants)", async () => {
    const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class where relname in ('discovery_candidates','candidate_status_history','discovery_rejections','discovery_targets')",
    );
    expect(rls.rows).toHaveLength(4);
    for (const r of rls.rows) expect(r.relrowsecurity).toBe(true);
  });

  it("M4.6: claim_candidates claims highest priority first and release_expired_leases returns stale investigating rows", async () => {
    const wLow = await walletId("BfYrCs8h7aV0tJ3dQw9zMv4xFo2iPk6bEu7LcHnS3AyR");
    const wHigh = await walletId("CgZsDt9i8bW1uK4eRx0aNw5yGp3jQl7cFv8MdIoT4BzS");
    const cLow = (await newCandidate(wLow)).out_candidate_id;
    const cHigh = (await newCandidate(wHigh)).out_candidate_id;
    await db.query("update discovery_candidates set priority=10 where id=$1", [cLow]);
    await db.query("update discovery_candidates set priority=90 where id=$1", [cHigh]);
    await transition(cLow, "queued");
    await transition(cHigh, "queued");

    const t0 = "2026-11-29T12:00:00Z";
    const claimed = await db.query<{ id: string; status: string; attempts: number }>(
      "select id, status, attempts from claim_candidates(1, 600, $1::timestamptz)",
      [t0],
    );
    expect(claimed.rows).toHaveLength(1);
    expect(claimed.rows[0]!.id).toBe(cHigh);
    expect(claimed.rows[0]!.status).toBe("investigating");
    expect(claimed.rows[0]!.attempts).toBe(1);

    // Not expired yet at +5m
    const rel0 = await db.query<{ release_expired_leases: number }>("select release_expired_leases($1::timestamptz)", ["2026-11-29T12:05:00Z"]);
    expect(rel0.rows[0]!.release_expired_leases).toBe(0);

    // Expired at +11m
    const rel1 = await db.query<{ release_expired_leases: number }>("select release_expired_leases($1::timestamptz)", ["2026-11-29T12:11:00Z"]);
    expect(rel1.rows[0]!.release_expired_leases).toBe(1);
  });
});

describe("SQL migration 0009 (M4 fixes)", () => {
  const walletId = async (addr: string) => (await ingest("src-m4", `k-${addr}`, "2026-11-20T00:00:00Z", addr)).out_wallet_id;
  const newCandidate = async (wid: string) =>
    (await db.query<{ out_candidate_id: string }>("select * from create_candidate($1,'seed_list','reason',10,'prio-1','{}'::jsonb,'user','2026-11-20T00:00:00Z')", [wid])).rows[0]!;
  const transition = (id: string, to: string) => db.query("select * from transition_candidate($1,$2,null,null,'system:test',null)", [id, to]);
  it("defer_candidate is atomic: queued + backoff + attempt refund in one call, so it is not claimable before its backoff", async () => {
    const w = await walletId("DhAtEu0j9cX2vL5fSy1bOx6zHq4kRm8dGw9NeJpU5CaT");
    const c = (await newCandidate(w)).out_candidate_id;
    await transition(c, "queued");
    await db.query("update discovery_candidates set priority=100 where id=$1", [c]); // earlier tests leave other queued rows
    await db.query("select * from claim_candidates(1, 600, $1::timestamptz)", ["2026-11-29T12:00:00Z"]);
    const r = await db.query<{ status: string; attempts: number; next_attempt_at: Date; lease_until: Date | null }>(
      "select status, attempts, next_attempt_at, lease_until from defer_candidate($1, $2::timestamptz, 'budget', true, 'worker', $3::timestamptz)",
      [c, "2026-11-30T00:00:00Z", "2026-11-29T12:01:00Z"],
    );
    expect(r.rows[0]).toMatchObject({ status: "queued", attempts: 0, lease_until: null });
    expect(r.rows[0]!.next_attempt_at.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    const early = await db.query("select id from claim_candidates(5, 600, $1::timestamptz)", ["2026-11-29T13:00:00Z"]);
    expect(early.rows.map((x: any) => x.id)).not.toContain(c); // eslint-disable-line @typescript-eslint/no-explicit-any
    const late = await db.query("select id from claim_candidates(5, 600, $1::timestamptz)", ["2026-11-30T00:00:01Z"]);
    expect(late.rows.map((x: any) => x.id)).toContain(c); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it("defer_candidate refuses a candidate that is not investigating (status_conflict)", async () => {
    const w = await walletId("EiBuFv1k0dY3wM6gTz2cPy7aIr5lSn9eHx0OfKqV6DbU");
    const c = (await newCandidate(w)).out_candidate_id;
    await expect(db.query("select * from defer_candidate($1, null, 'x', false, 'worker')", [c])).rejects.toThrow(/status_conflict/);
  });

  it("schedule_candidate_retry: backoff -> queued; null -> rejected with retry_exhausted", async () => {
    const w = await walletId("FjCvGw2l1eZ4xN7hUa3dQz8bJs6mTo0fIy1PgLrW7EcV");
    const c = (await newCandidate(w)).out_candidate_id;
    await transition(c, "queued");
    await db.query("update discovery_candidates set priority=100 where id=$1", [c]);
    await db.query("select * from claim_candidates(1, 600, $1::timestamptz)", ["2026-11-29T12:00:00Z"]);
    const a = await db.query<{ status: string; reason_code: string; next_attempt_at: Date }>(
      "select status, reason_code, next_attempt_at from schedule_candidate_retry($1, $2::timestamptz, 'network', 'worker', $3::timestamptz)",
      [c, "2026-11-29T12:05:00Z", "2026-11-29T12:00:30Z"],
    );
    expect(a.rows[0]).toMatchObject({ status: "queued", reason_code: "retry_scheduled" });
    await db.query("update discovery_candidates set priority=100 where id=$1", [c]);
    await db.query("select * from claim_candidates(1, 600, $1::timestamptz)", ["2026-11-29T12:06:00Z"]);
    const b = await db.query<{ status: string; reason_code: string }>("select status, reason_code from schedule_candidate_retry($1, null, 'network', 'worker')", [c]);
    expect(b.rows[0]).toEqual({ status: "rejected", reason_code: "retry_exhausted" });
  });

  it("queue functions are no longer executable by anon / authenticated", async () => {
    const r = await db.query<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(
      `select p.proname fn,
              has_function_privilege('anon', p.oid, 'execute') anon,
              has_function_privilege('authenticated', p.oid, 'execute') auth,
              has_function_privilege('service_role', p.oid, 'execute') svc
         from pg_proc p where p.proname in ('claim_candidates','release_expired_leases','defer_candidate','schedule_candidate_retry')`,
    );
    expect(r.rows).toHaveLength(4);
    for (const x of r.rows) expect(x).toMatchObject({ anon: false, auth: false, svc: true });
  });
});

describe("SQL migration 0010 (M4 hardening)", () => {
  it("transition_candidate enforces the user-only moves in SQL (archived->new, qualified->investigating)", async () => {
    const w = (await ingest("src-m4", "k-0010", "2026-11-20T00:00:00Z", "GkDwHx3m2fA5yO8iVb4eRa9cKt7nUp1gJz2QhMsX8FdW")).out_wallet_id;
    const c = (await db.query<{ out_candidate_id: string }>("select * from create_candidate($1,'seed_list','r',10,'prio-1','{}'::jsonb,'user','2026-11-20T00:00:00Z')", [w])).rows[0]!.out_candidate_id;
    const t = (to: string, actor: string, code: string | null = null) => db.query("select * from transition_candidate($1,$2,$3,null,$4,null)", [c, to, code, actor]);
    await t("archived", "system:test");
    await expect(t("new", "worker:x")).rejects.toThrow(/user_action_required/);
    await expect(t("new", "user:radar")).resolves.toBeTruthy();
  });

  it("apply_discovery_settings_update changes settings and writes the audit rows in one call", async () => {
    const r = await db.query<{ enabled: boolean; paused_at: Date | null; updated_by: string }>(
      "select enabled, paused_at, updated_by from apply_discovery_settings_update('user:t', $1::jsonb, $2::jsonb, $3::timestamptz)",
      [JSON.stringify({ enabled: true, paused_at: "2026-11-29T10:00:00Z", qualification: { minSwaps: 20 } }), JSON.stringify([{ action: "discovery.enabled", detail: { before: false, after: true } }, { action: "discovery.paused", detail: {} }]), "2026-11-29T10:00:00Z"],
    );
    expect(r.rows[0]).toMatchObject({ enabled: true, updated_by: "user:t" });
    expect(r.rows[0]!.paused_at).not.toBeNull();
    const a = await db.query<{ action: string }>("select action from audit_log where actor='user:t' order by id");
    expect(a.rows.map((x) => x.action)).toEqual(["discovery.enabled", "discovery.paused"]);
    const q = await db.query<{ qualification: { minSwaps: number } }>("select qualification from discovery_settings");
    expect(q.rows[0]!.qualification).toEqual({ minSwaps: 20 });
    // resume: explicit null clears the pause, untouched keys stay
    const r2 = await db.query<{ enabled: boolean; paused_at: Date | null }>("select enabled, paused_at from apply_discovery_settings_update('user:t', $1::jsonb, '[]'::jsonb)", [JSON.stringify({ paused_at: null })]);
    expect(r2.rows[0]).toEqual({ enabled: true, paused_at: null });
    await db.query("update discovery_settings set enabled=false, qualification='{}'::jsonb"); // later describes expect the defaults
  });

  it("apply_discovery_source_update changes the source + audit together and rejects an unknown source", async () => {
    await db.query("insert into discovery_sources (id,label) values ('early-buyers','Early buyers') on conflict do nothing");
    const r = await db.query<{ enabled: boolean; config: { minIntervalMinutes: number } }>(
      "select enabled, config from apply_discovery_source_update('user:t', 'early-buyers', $1::jsonb, $2::jsonb)",
      [JSON.stringify({ enabled: false, config: { minIntervalMinutes: 720 } }), JSON.stringify([{ action: "discovery.source.enabled", detail: {} }, { action: "discovery.source.config", detail: {} }])],
    );
    expect(r.rows[0]).toMatchObject({ enabled: false, config: { minIntervalMinutes: 720 } });
    const a = await db.query("select 1 from audit_log where entity_id='early-buyers' and actor='user:t'");
    expect(a.rows).toHaveLength(2);
    await expect(db.query("select * from apply_discovery_source_update('user:t','nope','{}'::jsonb,'[]'::jsonb)")).rejects.toThrow(/unknown_source/);
  });

  it("discovery_targets has holders_scanned_at and the new functions are service_role only", async () => {
    const c = await db.query("select 1 from information_schema.columns where table_name='discovery_targets' and column_name='holders_scanned_at'");
    expect(c.rows).toHaveLength(1);
    const r = await db.query<{ anon: boolean; svc: boolean }>("select has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('service_role', p.oid, 'execute') svc from pg_proc p where proname in ('apply_discovery_settings_update','apply_discovery_source_update')");
    expect(r.rows).toHaveLength(2);
    for (const x of r.rows) expect(x).toEqual({ anon: false, svc: true });
  });
});

describe("SQL migration 0007 (M4.8 runs, budget, settings)", () => {
  const T = "2026-11-30T10:00:00Z";
  const start = (trigger = "manual", at = T, stale = 900) =>
    db.query<{ id: string; status: string }>("select * from start_discovery_run($1,'t',$2::timestamptz,$3)", [trigger, at, stale]);

  it("allows only one running run; a stale lock is closed as failed first", async () => {
    await db.exec("delete from discovery_runs");
    const a = await start();
    expect(a.rows).toHaveLength(1);
    expect((await start("tick", "2026-11-30T10:05:00Z")).rows).toHaveLength(0); // locked
    await expect(db.query("insert into discovery_runs (trigger, actor) values ('tick','x')")).rejects.toThrow(); // unique index
    const c = await start("tick", "2026-11-30T10:16:00Z"); // > 15 min later
    expect(c.rows).toHaveLength(1);
    const old = await db.query<{ status: string; errors: Array<{ code: string }> }>("select status, errors from discovery_runs where id=$1", [a.rows[0]!.id]);
    expect(old.rows[0]!.status).toBe("failed");
    expect(old.rows[0]!.errors[0]!.code).toBe("stale_lock");
  });

  it("validates trigger/status and requires finished_at exactly when not running", async () => {
    await db.exec("update discovery_runs set status='complete', finished_at=now() where status='running'");
    await expect(db.query("insert into discovery_runs (trigger, actor) values ('cron','x')")).rejects.toThrow();
    await expect(db.query("insert into discovery_runs (trigger, actor, status) values ('tick','x','complete')")).rejects.toThrow(); // complete without finished_at
  });

  it("reserve_provider_usage grants at most the remaining budget and never goes negative; release never goes below zero", async () => {
    const r = (calls: number, cap: number) => db.query<{ out_granted: number; out_used: number }>("select * from reserve_provider_usage('rsv-test','2026-11-30',$1,$2)", [calls, cap]);
    expect((await r(7, 10)).rows[0]).toEqual({ out_granted: 7, out_used: 7 });
    expect((await r(7, 10)).rows[0]).toEqual({ out_granted: 3, out_used: 10 });
    expect((await r(5, 10)).rows[0]).toEqual({ out_granted: 0, out_used: 10 });
    expect((await r(-4, 10)).rows[0]!.out_granted).toBe(0);
    await db.query("select release_provider_usage('rsv-test','2026-11-30',4)");
    expect((await r(9, 10)).rows[0]).toEqual({ out_granted: 4, out_used: 10 });
    const rel = await db.query<{ release_provider_usage: number }>("select release_provider_usage('rsv-test','2026-11-30',999)");
    expect(rel.rows[0]!.release_provider_usage).toBe(0);
  });

  it("discovery_settings is a singleton, automation is OFF by default and paused_at is empty", async () => {
    const s = await db.query<{ enabled: boolean; paused_at: string | null }>("select enabled, paused_at from discovery_settings");
    expect(s.rows).toEqual([{ enabled: false, paused_at: null }]);
    await expect(db.query("insert into discovery_settings (id) values (false)")).rejects.toThrow();
    await expect(db.query("insert into discovery_settings (id) values (true)")).rejects.toThrow();
  });
});

describe("SQL migration 0008 (M4.9i qualification rules)", () => {
  it("adds a jsonb object column defaulting to {} on the settings singleton", async () => {
    const r = await db.query<{ qualification: unknown }>("select qualification from discovery_settings where id");
    expect(r.rows[0]!.qualification).toEqual({});
    await db.exec("update discovery_settings set qualification = '{\"minSwaps\":5}'::jsonb");
    await expect(db.exec("update discovery_settings set qualification = '[1]'::jsonb")).rejects.toThrow();
    await db.exec("update discovery_settings set qualification = '{}'::jsonb");
  });
});

describe("0018 token qualification overrides", () => {
  it("requires a note of at least 10 characters and a pass/fail status", async () => {
    const t = await db.query<{ id: string }>("insert into tokens (chain, address, source) values ('solana','OverrideProbeMint111111111111111111111111111','test') returning id");
    const id = t.rows[0]!.id;
    await expect(db.query("insert into token_qualification_overrides (token_id,status,note) values ($1,'pass','short')", [id])).rejects.toThrow();
    await expect(db.query("insert into token_qualification_overrides (token_id,status,note) values ($1,'unknown','long enough note here')", [id])).rejects.toThrow();
    await db.query("insert into token_qualification_overrides (token_id,status,note) values ($1,'pass','long enough note here')", [id]);
  });
  it("creates the table", async () => {
    const r = await db.query("select 1 from information_schema.tables where table_name='token_qualification_overrides'");
    expect(r.rows.length).toBe(1);
  });
});

describe("0019 token early buyers", () => {
  it("dedupes per token+wallet and enforces the excluded/tag/rank invariant", async () => {
    const t = await db.query<{ id: string }>("insert into tokens (chain, address, source) values ('solana','EarlyBuyerProbeMint1111111111111111111111111','test') returning id");
    const id = t.rows[0]!.id;
    const ins = (wallet: string, excluded: boolean, rank: number | null, tag: string | null) =>
      db.query(
        "insert into token_early_buyers (token_id,chain,mint,wallet_address,rank,excluded,tag,first_buy_at,signature,provider) values ($1,'solana','m',$2,$3,$4,$5,now(),'sig','helius')",
        [id, wallet, rank, excluded, tag],
      );
    await ins("W1", false, 1, null);
    await expect(ins("W1", false, 2, null)).rejects.toThrow(); // unique(token, wallet)
    await expect(ins("W2", true, 1, "pool")).rejects.toThrow(); // excluded must have no rank
    await expect(ins("W3", true, null, null)).rejects.toThrow(); // excluded must have a tag
    await expect(ins("W4", false, null, null)).rejects.toThrow(); // ranked needs a rank
    await expect(ins("W5", true, null, "bogus")).rejects.toThrow(); // tag vocabulary
    await ins("W6", true, null, "pool");
  });
});

describe("0020 wallet lifecycle", () => {
  const W = "LifecycleProbeWallet111111111111111111111111";
  const newWallet = async () => (await ingest("lifecycle-probe", "lp1", "2026-11-20T00:00:00Z", W)).out_wallet_id;

  it("one lifecycle row per wallet and a closed state vocabulary", async () => {
    const id = await newWallet();
    await db.query("insert into wallet_lifecycle (wallet_id, state) values ($1,'investigating')", [id]);
    await expect(db.query("insert into wallet_lifecycle (wallet_id, state) values ($1,'elite')", [id])).rejects.toThrow(); // primary key
    await expect(db.query("update wallet_lifecycle set state='legend' where wallet_id=$1", [id])).rejects.toThrow(); // vocabulary
    await db.query("update wallet_lifecycle set state='elite', pinned=true where wallet_id=$1", [id]);
  });

  it("manual history rows need a user actor and an audit note; automation must be 'system'", async () => {
    const id = await newWallet();
    const ins = (actor: string, reason: string, note: string | null, to = "watch") =>
      db.query("insert into wallet_lifecycle_history (wallet_id, from_state, to_state, actor, reason_code, note) values ($1,'emerging',$2,$3,$4,$5)", [id, to, actor, reason, note]);
    await expect(ins("user", "manual_override", null)).rejects.toThrow();
    await expect(ins("user", "manual_override", "short")).rejects.toThrow();
    await expect(ins("system", "manual_override", "long enough audit note")).rejects.toThrow();
    await expect(ins("user:ravi", "promoted_score_and_evidence", "x")).rejects.toThrow(); // automation reasons must be system
    await expect(ins("system", "made_up_reason", null)).rejects.toThrow();
    await expect(ins("system", "manual_override", "long enough audit note", "legend")).rejects.toThrow();
    await ins("user:ravi", "manual_override", "long enough audit note");
    await ins("system", "demoted_to_watch", "score fell");
  });

  it("history is append-only (updates are rejected)", async () => {
    const id = await newWallet();
    await db.query("insert into wallet_lifecycle_history (wallet_id, from_state, to_state, actor, reason_code, note) values ($1,null,'investigating','system','first_evaluation','x')", [id]);
    await expect(db.query("update wallet_lifecycle_history set note='edited' where wallet_id=$1", [id])).rejects.toThrow(/append-only/);
  });

  it("deleting a wallet removes its lifecycle rows", async () => {
    const id = (await ingest("lifecycle-probe", "lp2", "2026-11-21T00:00:00Z", "LifecycleProbeWallet2222222222222222222222222")).out_wallet_id;
    await db.query("insert into wallet_lifecycle (wallet_id, state) values ($1,'watch')", [id]);
    await db.query("insert into wallet_lifecycle_history (wallet_id, from_state, to_state, actor, reason_code) values ($1,null,'watch','system','demoted_to_watch')", [id]);
    await db.query("delete from wallets where id=$1", [id]);
    const r = await db.query<{ n: number }>("select (select count(*) from wallet_lifecycle where wallet_id=$1)::int + (select count(*) from wallet_lifecycle_history where wallet_id=$1)::int n", [id]);
    expect(r.rows[0]!.n).toBe(0);
  });
});


describe("0021 token queue priority and qualification settings", () => {
  const mk = async (addr: string) => (await db.query<{ id: string }>("insert into tokens (chain, address, source) values ('solana',$1,'test') returning id", [addr])).rows[0]!.id;

  it("claims the highest priority first, oldest first within a priority", async () => {
    await db.query("delete from token_candidate_queue");
    const a = await mk("PrioProbeMintA11111111111111111111111111111");
    const b = await mk("PrioProbeMintB11111111111111111111111111111");
    const c = await mk("PrioProbeMintC11111111111111111111111111111");
    await db.query("select * from enqueue_qualified_token($1,'solana','a',1::smallint)", [a]);
    await db.query("select * from enqueue_qualified_token($1,'solana','b',2::smallint)", [b]);
    await db.query("select * from enqueue_qualified_token($1,'solana','c',1::smallint)", [c]);
    const order: string[] = [];
    for (let i = 0; i < 3; i++) order.push((await db.query<{ token_id: string }>("select * from claim_next_token_queue_item()")).rows[0]!.token_id);
    expect(order).toEqual([b, a, c]);
  });

  it("re-enqueue keeps the greater priority and never duplicates", async () => {
    await db.query("delete from token_candidate_queue");
    const t = await mk("PrioProbeMintD11111111111111111111111111111");
    await db.query("select * from enqueue_qualified_token($1,'solana','d',2::smallint)", [t]);
    await db.query("select * from enqueue_qualified_token($1,'solana','d',0::smallint)", [t]);
    const r = await db.query<{ priority: number; n: number }>("select max(priority)::int priority, count(*)::int n from token_candidate_queue where token_id=$1", [t]);
    expect(r.rows[0]).toEqual({ priority: 2, n: 1 });
    await expect(db.query("update token_candidate_queue set priority=11 where token_id=$1", [t])).rejects.toThrow();
  });

  it("settings keep a single row and the audit history is append-only", async () => {
    await db.query("insert into token_qualification_settings (id, overrides, updated_by) values (1,'{\"minLiquidityUsd\":8000}','user:radar')");
    await expect(db.query("insert into token_qualification_settings (id) values (2)")).rejects.toThrow();
    await db.query("insert into token_qualification_settings_history (overrides, actor) values ('{}','user:radar')");
    await expect(db.query("insert into token_qualification_settings_history (overrides, actor) values ('{}','  ')")).rejects.toThrow();
    await expect(db.query("update token_qualification_settings_history set actor='x'")).rejects.toThrow();
    await expect(db.query("delete from token_qualification_settings_history")).rejects.toThrow();
  });
});

describe("0022 early-buyer price and extraction progress", () => {
  const newToken = async (mint: string) => (await db.query<{ id: string }>("insert into tokens (chain, address, source) values ('solana',$1,'test') returning id", [mint])).rows[0]!.id;

  it("stores a calculated price per buy and rejects a non-positive one", async () => {
    const id = await newToken("PriceProbeMint111111111111111111111111111111");
    const ins = (wallet: string, price: number | null) =>
      db.query("insert into token_early_buyers (token_id,chain,mint,wallet_address,rank,first_buy_at,signature,provider,price_per_token) values ($1,'solana','m',$2,1,now(),'sig','helius',$3)", [id, wallet, price]);
    await ins("P1", 0.015);
    await ins("P2", null); // rows stored before 0022 / unpriced quotes stay null
    await expect(ins("P3", 0)).rejects.toThrow();
    await expect(ins("P4", -1)).rejects.toThrow();
  });

  it("keeps exactly one progress row per token with a closed status vocabulary", async () => {
    const id = await newToken("ProgressProbeMint1111111111111111111111111111");
    const ins = (status: string, cursor: string | null, launch: boolean) =>
      db.query("insert into token_extraction_progress (token_id,chain,mint,status,cursor,launch_reached) values ($1,'solana','m',$2,$3,$4)", [id, status, cursor, launch]);
    await ins("in_progress", "sig-5", false);
    await expect(ins("in_progress", "sig-9", false)).rejects.toThrow(); // primary key (token_id)
    await expect(db.query("update token_extraction_progress set status='paused' where token_id=$1", [id])).rejects.toThrow(); // vocabulary
    await db.query("update token_extraction_progress set status='capped', cursor='sig-2' where token_id=$1", [id]);
  });

  it("launch is only reached by a complete extraction, and a complete one has no cursor", async () => {
    const id = await newToken("ProgressProbeMint2222222222222222222222222222");
    await expect(db.query("insert into token_extraction_progress (token_id,chain,mint,status,cursor,launch_reached) values ($1,'solana','m','complete','sig-1',true)", [id])).rejects.toThrow();
    await expect(db.query("insert into token_extraction_progress (token_id,chain,mint,status,launch_reached) values ($1,'solana','m','capped',true)", [id])).rejects.toThrow();
    await expect(db.query("insert into token_extraction_progress (token_id,chain,mint,status,launch_reached) values ($1,'solana','m','complete',false)", [id])).rejects.toThrow();
    await db.query("insert into token_extraction_progress (token_id,chain,mint,status,launch_reached) values ($1,'solana','m','complete',true)", [id]);
  });

  it("deleting a token removes its progress", async () => {
    const id = await newToken("ProgressProbeMint3333333333333333333333333333");
    await db.query("insert into token_extraction_progress (token_id,chain,mint,status) values ($1,'solana','m','in_progress')", [id]);
    await db.query("delete from tokens where id=$1", [id]);
    const r = await db.query<{ n: number }>("select count(*)::int n from token_extraction_progress where token_id=$1", [id]);
    expect(r.rows[0]!.n).toBe(0);
  });
});

describe("0023 entity labels", () => {
  const ADDR = "LabelProbeAddress1111111111111111111111111111";
  const base = "insert into entity_labels (chain,address,category,label,source_class,source,source_id,confidence) values";

  it("stores a label with provenance and rejects invalid rows", async () => {
    await db.query(`${base} ('solana',$1,'exchange','Acme','import','file-1','',0.9)`, [ADDR]);
    const r = await db.query<{ status: string; aliases: string[]; confidence: string }>("select status, aliases, confidence from entity_labels where address=$1", [ADDR]);
    expect(r.rows[0]!.status).toBe("active");
    expect(r.rows[0]!.aliases).toEqual([]);
    expect(Number(r.rows[0]!.confidence)).toBe(0.9);
    await expect(db.query(`${base} ('solana',$1,'wizard','Acme','import','file-2','',0.9)`, [ADDR])).rejects.toThrow(); // category
    await expect(db.query(`${base} ('solana',$1,'exchange','Acme','import','file-2','',1.5)`, [ADDR])).rejects.toThrow(); // confidence
    await expect(db.query(`${base} ('solana',$1,'exchange','  ','import','file-2','',0.5)`, [ADDR])).rejects.toThrow(); // blank label
    await expect(db.query(`${base} ('solana',$1,'exchange','Acme','builtin','file-2','',0.5)`, [ADDR])).rejects.toThrow(); // source class
    await expect(db.query(`${base} ('base','0xABCDEF0123456789abcdef0123456789ABCDEF01','exchange','Acme','import','file-2','',0.5)`)).rejects.toThrow(); // EVM lower-case
  });

  it("keeps one row per (chain, address, source, source id) but lets different sources disagree", async () => {
    await expect(db.query(`${base} ('solana',$1,'exchange','Acme again','import','file-1','',0.7)`, [ADDR])).rejects.toThrow(); // same key
    await db.query(`${base} ('solana',$1,'individual','Someone','external','prov-x','r1',0.4)`, [ADDR]); // another source: allowed
    const r = await db.query<{ n: number }>("select count(*)::int n from entity_labels where address=$1", [ADDR]);
    expect(r.rows[0]!.n).toBe(2);
  });

  it("history is append-only, and a retraction needs an audit note", async () => {
    await db.query("insert into entity_label_history (chain,address,source,source_id,action,actor,note) values ('solana',$1,'file-1','','created','user',null)", [ADDR]);
    await expect(db.query("insert into entity_label_history (chain,address,source,source_id,action,actor,note) values ('solana',$1,'file-1','','retracted','user','short')", [ADDR])).rejects.toThrow();
    await db.query("insert into entity_label_history (chain,address,source,source_id,action,actor,note) values ('solana',$1,'file-1','','retracted','user','source withdrew the label')", [ADDR]);
    await expect(db.query("update entity_label_history set note='edited' where address=$1", [ADDR])).rejects.toThrow(/append-only/);
  });
});

describe("0024 cluster runs and feedback", () => {
  const run = async (chain: string, version: number, status = "complete") =>
    (await db.query<{ id: string }>("insert into wallet_cluster_runs (chain, version, algorithm, status) values ($1,$2,'cluster-2',$3) returning id", [chain, version, status])).rows[0]!.id;
  const fbRow = "insert into wallet_cluster_feedback (chain, cluster_key, members, verdict, actor, note) values ($1,$2,$3,$4,'user',$5)";

  it("numbers runs per chain and rejects a duplicate version", async () => {
    await run("solana", 1);
    await run("solana", 2);
    await run("base", 1); // another chain may reuse the number
    await expect(run("solana", 2)).rejects.toThrow();
    await expect(db.query("insert into wallet_cluster_runs (chain, version, algorithm, status) values ('solana',3,'cluster-2','half-done')")).rejects.toThrow(); // status
    await expect(db.query("insert into wallet_cluster_runs (chain, version, algorithm) values ('solana',-1,'cluster-2')")).rejects.toThrow(); // version
  });

  it("keeps one cluster per member set per run, and deleting a run removes its clusters", async () => {
    const id = await run("solana", 10);
    const ins = "insert into wallet_clusters (chain, size, run_id, cluster_key, member_addresses) values ('solana',2,$1,$2,$3)";
    await db.query(ins, [id, "cl-aaaaaaaaaaaaaaaa", ["A", "B"]]);
    await expect(db.query(ins, [id, "cl-aaaaaaaaaaaaaaaa", ["A", "B"]])).rejects.toThrow();
    const next = await run("solana", 11);
    await db.query(ins, [next, "cl-aaaaaaaaaaaaaaaa", ["A", "B"]]); // same member set in a later run is the normal case
    // legacy rows without a key are not constrained
    await db.query("insert into wallet_clusters (chain, size, run_id) values ('solana',2,$1)", [id]);
    await db.query("insert into wallet_clusters (chain, size, run_id) values ('solana',2,$1)", [id]);
    await db.query("delete from wallet_cluster_runs where id=$1", [id]);
    const left = await db.query<{ n: number }>("select count(*)::int n from wallet_clusters where run_id=$1", [id]);
    expect(left.rows[0]!.n).toBe(0);
    const kept = await db.query<{ n: number }>("select count(*)::int n from wallet_clusters where run_id=$1", [next]);
    expect(kept.rows[0]!.n).toBe(1);
  });

  it("stores a decision and rejects invalid ones", async () => {
    const key = "cl-1111111111111111";
    await db.query(fbRow, ["solana", key, ["A", "B", "C"], "dismissed", "shared exchange deposit address"]);
    await expect(db.query(fbRow, ["solana", key, ["A", "B", "C"], "dismissed", "too short"])).rejects.toThrow(); // note
    await expect(db.query(fbRow, ["solana", key, ["A", "B", "C"], "maybe", "valid length of the note"])).rejects.toThrow(); // verdict
    await expect(db.query(fbRow, ["solana", key, ["A"], "dismissed", "valid length of the note"])).rejects.toThrow(); // one member
    await expect(db.query(fbRow, ["dogechain", key, ["A", "B"], "dismissed", "valid length of the note"])).rejects.toThrow(); // chain
    await expect(db.query(fbRow, ["solana", key, ["A", "B"], "dismissed", "          "])).rejects.toThrow(); // blank note
  });

  it("decisions are append-only and the latest-per-cluster view returns the newest one", async () => {
    const key = "cl-2222222222222222";
    await db.query(fbRow, ["solana", key, ["A", "B"], "dismissed", "first look: looks unrelated"]);
    await db.query(fbRow, ["solana", key, ["A", "B"], "confirmed", "second look: direct transfers"]);
    await expect(db.query("update wallet_cluster_feedback set note='edited note, long enough' where cluster_key=$1", [key])).rejects.toThrow(/append-only/);
    await expect(db.query("delete from wallet_cluster_feedback where cluster_key=$1", [key])).rejects.toThrow(/append-only/);
    const all = await db.query<{ n: number }>("select count(*)::int n from wallet_cluster_feedback where cluster_key=$1", [key]);
    expect(all.rows[0]!.n).toBe(2);
    const latest = await db.query<{ verdict: string }>("select verdict from wallet_cluster_review_latest where cluster_key=$1", [key]);
    expect(latest.rows).toEqual([{ verdict: "confirmed" }]);
  });

  it("decisions have no foreign key to runs: pruning a run never removes a decision", async () => {
    const key = "cl-3333333333333333";
    const id = await run("solana", 20);
    await db.query("insert into wallet_clusters (chain, size, run_id, cluster_key, member_addresses) values ('solana',2,$1,$2,'{A,B}')", [id, key]);
    await db.query(fbRow, ["solana", key, ["A", "B"], "confirmed", "kept after the run is pruned"]);
    await db.query("delete from wallet_cluster_runs where id=$1", [id]);
    const r = await db.query<{ n: number }>("select count(*)::int n from wallet_cluster_feedback where cluster_key=$1", [key]);
    expect(r.rows[0]!.n).toBe(1);
  });
});

describe("0024 backfill of clusters stored before versioning", () => {
  it("turns existing clusters into run 0 and can be applied twice", async () => {
    const legacy = new PGlite();
    await legacy.exec("create role anon; create role authenticated; create role service_role;");
    const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
    const last = files.find((f) => f.startsWith("0024_"))!;
    for (const f of files.filter((x) => x < last)) await legacy.exec(readFileSync(join(dir, f), "utf8"));
    await legacy.exec("insert into wallet_clusters (chain, label, size) values ('solana','Cluster 1',3),('solana','Cluster 2',2),('base','Cluster 1',2)");
    const sql = readFileSync(join(dir, last), "utf8");
    await legacy.exec(sql);
    await legacy.exec(sql); // idempotent
    const runs = await legacy.query<{ chain: string; version: number; algorithm: string; status: string; cluster_count: number }>("select chain, version, algorithm, status, cluster_count from wallet_cluster_runs order by chain");
    expect(runs.rows).toEqual([
      { chain: "base", version: 0, algorithm: "cluster-1", status: "complete", cluster_count: 1 },
      { chain: "solana", version: 0, algorithm: "cluster-1", status: "complete", cluster_count: 2 },
    ]);
    const orphans = await legacy.query<{ n: number }>("select count(*)::int n from wallet_clusters where run_id is null");
    expect(orphans.rows[0]!.n).toBe(0);
    await legacy.close();
  });
});

describe("SMR-M12 0025 wallet monitoring tables", () => {
  const WALLET = "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs";
  const ev = `insert into wallet_activity_events (wallet_id, wallet_address, signature, token_mint, side, block_time, token_amount, quote_mint, quote_amount, quote_kind, source, tier)
              values ($1, $2, $3, $4, $5, now(), 5, 'So11111111111111111111111111111111111111112', 2, 'SOL', 'JUPITER', 'priority')`;
  let walletId: string;
  beforeAll(async () => {
    walletId = (await ingest("manual", "m12", "2026-12-01T00:00:00Z", WALLET)).out_wallet_id;
  });

  it("starts paused", async () => {
    const r = await db.query<{ paused: boolean }>("select paused from wallet_monitor_control where id = 1");
    expect(r.rows).toEqual([{ paused: true }]);
    await expect(db.query("insert into wallet_monitor_control (id, paused) values (2, false)")).rejects.toThrow(); // single row only
  });

  it("an event is unique per wallet, signature, token and side", async () => {
    await db.query(ev, [walletId, WALLET, "sig1", "MINT1", "buy"]);
    await expect(db.query(ev, [walletId, WALLET, "sig1", "MINT1", "buy"])).rejects.toThrow(/dedupe|unique/i);
    await db.query(ev, [walletId, WALLET, "sig1", "MINT1", "sell"]); // token-for-token swap: other side is a different event
    await db.query(ev, [walletId, WALLET, "sig1", "MINT2", "buy"]);
    const r = await db.query<{ n: number }>("select count(*)::int n from wallet_activity_events where wallet_id=$1", [walletId]);
    expect(r.rows[0]!.n).toBe(3);
  });

  it("ON CONFLICT DO NOTHING returns only the new rows (what the adapter relies on to count inserts)", async () => {
    const sql = `${ev} on conflict (wallet_id, signature, token_mint, side) do nothing returning id`;
    const again = await db.query(sql, [walletId, WALLET, "sig1", "MINT1", "buy"]);
    expect(again.rows).toHaveLength(0);
    const fresh = await db.query(sql, [walletId, WALLET, "sig9", "MINT1", "buy"]);
    expect(fresh.rows).toHaveLength(1);
  });

  it("rejects malformed events", async () => {
    await expect(db.query(ev, [walletId, WALLET, "sig2", "MINT1", "hold"])).rejects.toThrow(); // side
    await expect(db.query(ev.replace("values ($1, $2, $3, $4, $5, now(), 5,", "values ($1, $2, $3, $4, $5, now(), 0,"), [walletId, WALLET, "sig3", "MINT1", "buy"])).rejects.toThrow(); // amount > 0
    await expect(db.query(ev, [walletId, "short", "sig4", "MINT1", "buy"])).rejects.toThrow(); // address length
  });

  it("monitor state validates tier and watermark order, and cascades with the wallet", async () => {
    const st = "insert into wallet_monitor_state (wallet_id, tier, enrolled_at, watermark_at) values ($1, $2, $3::timestamptz, $4::timestamptz)";
    await expect(db.query(st, [walletId, "elite", "2026-12-02T00:00:00Z", "2026-12-02T00:00:00Z"])).rejects.toThrow(); // tier
    await expect(db.query(st, [walletId, "priority", "2026-12-02T00:00:00Z", "2026-12-01T00:00:00Z"])).rejects.toThrow(); // watermark before enrollment
    await db.query(st, [walletId, "priority", "2026-12-02T00:00:00Z", "2026-12-02T00:00:00Z"]);
    await db.query("delete from wallets where id=$1", [walletId]);
    const s = await db.query<{ n: number }>("select count(*)::int n from wallet_monitor_state where wallet_id=$1", [walletId]);
    const e = await db.query<{ n: number }>("select count(*)::int n from wallet_activity_events where wallet_id=$1", [walletId]);
    expect(s.rows[0]!.n + e.rows[0]!.n).toBe(0);
  });

  it("run rows validate status and trigger", async () => {
    await db.query("insert into wallet_monitor_runs (trigger, status) values ('manual','ok')");
    await expect(db.query("insert into wallet_monitor_runs (trigger, status) values ('cron','ok')")).rejects.toThrow();
    await expect(db.query("insert into wallet_monitor_runs (trigger, status) values ('tick','done')")).rejects.toThrow();
  });
});

describe("SMR-M9 0026 backtracking tables", () => {
  const add = "insert into backtrack_campaigns (name, settings) values ('Winners', '{}') returning id";
  const wallet = "insert into backtrack_campaign_wallets (campaign_id, address, position, chain, evidence) values ($1, 'addr', 0, 'solana', $2::jsonb)";

  it("requires evidence, keeps one row per campaign wallet and cascades with the campaign", async () => {
    const id = (await db.query<{ id: string }>(add)).rows[0]!.id;
    await expect(db.query(wallet, [id, "[]"])).rejects.toThrow();
    await db.query(wallet, [id, '[{"tokenId":"t"}]']);
    await expect(db.query(wallet, [id, '[{"tokenId":"t"}]'])).rejects.toThrow();
    await db.query("delete from backtrack_campaigns where id=$1", [id]);
    const r = await db.query<{ n: number }>("select count(*)::int n from backtrack_campaign_wallets where campaign_id=$1", [id]);
    expect(r.rows[0]!.n).toBe(0);
  });

  it("the lease update admits one holder until it expires", async () => {
    const id = (await db.query<{ id: string }>(add)).rows[0]!.id;
    const lease = "update backtrack_campaigns set lease_holder=$2, lease_until=$4::timestamptz where id=$1 and (lease_until is null or lease_until <= $3::timestamptz) returning id";
    expect((await db.query(lease, [id, "a", "2026-12-02T10:00:00Z", "2026-12-02T10:05:00Z"])).rows).toHaveLength(1);
    expect((await db.query(lease, [id, "b", "2026-12-02T10:01:00Z", "2026-12-02T10:06:00Z"])).rows).toHaveLength(0);
    expect((await db.query(lease, [id, "b", "2026-12-02T10:05:00Z", "2026-12-02T10:10:00Z"])).rows).toHaveLength(1);
  });
});

describe("SMR-M13 0027 token signals", () => {
  const add = "insert into token_signals (id, mint, status, level, confidence, data, created_at, updated_at) values (gen_random_uuid(), $1, $2, 'watch', $3, '{}', now(), now())";
  it("allows one active signal per mint and bounds confidence", async () => {
    await db.query(add, ["M", "active", 0.5]);
    await expect(db.query(add, ["M", "active", 0.5])).rejects.toThrow(/unique|duplicate/i);
    await db.query(add, ["M", "expired", 0.5]);
    await expect(db.query(add, ["N", "active", 1.5])).rejects.toThrow();
  });
});

describe("SMR-M14 0028 settings and jobs", () => {
  it("saves values with history atomically and keeps history append-only", async () => {
    await db.query("select save_app_settings($1::jsonb, 'user', $2::jsonb)", ['{"dailyApiCap":100}', "[]"]);
    await db.query("select save_app_settings($1::jsonb, 'user', $2::jsonb)", ['{"dailyApiCap":200}', "[]"]);
    expect((await db.query("select data from app_settings")).rows).toEqual([{ data: { dailyApiCap: 200 } }]);
    expect((await db.query("select * from app_settings_history")).rows).toHaveLength(2);
    await expect(db.query("delete from app_settings_history")).rejects.toThrow(/append-only/);
    await expect(db.query("update app_settings_history set actor = 'x'")).rejects.toThrow(/append-only/);
  });
  it("starts paused with a single control row and validates run values", async () => {
    expect((await db.query("select paused from job_control")).rows).toEqual([{ paused: true }]);
    await expect(db.query("insert into job_control (id) values (false)")).rejects.toThrow();
    await expect(db.query("insert into job_runs (job_id, trigger, started_at) values ('signals', 'cron', now())")).rejects.toThrow();
    await expect(db.query("insert into job_runs (job_id, trigger, started_at, calls_used) values ('signals', 'tick', now(), -1)")).rejects.toThrow();
  });
});

describe("0029 token identities", () => {
  it("accepts a bounded identity and rejects a non-https logo", async () => {
    const add = "insert into token_identities (mint, symbol, logo_url, source, fetched_at) values ($1, $2, $3, 't', now())";
    await db.query(add, ["M1", "ABC", "https://dd.dexscreener.com/a.png"]);
    await expect(db.query(add, ["M2", "ABC", "http://x/a.png"])).rejects.toThrow();
    await expect(db.query(add, ["M3", "A".repeat(17), null])).rejects.toThrow();
  });
});

describe("0030 signal tracking", () => {
  it("stores one signal per key and rejects bad rows", async () => {
    const add = "insert into radar_signals (dedupe_key, kind, mint, created_at, independent, price_usd) values ($1, $2, 'M', now(), $3, $4)";
    await db.query(add, ["k1", "buy", 2, 0.5]);
    await expect(db.query(add, ["k1", "buy", 2, 0.5])).rejects.toThrow();
    await expect(db.query(add, ["k2", "hold", 2, 0.5])).rejects.toThrow();
    await expect(db.query(add, ["k3", "buy", 0, 0.5])).rejects.toThrow();
    await expect(db.query(add, ["k4", "buy", 2, 0])).rejects.toThrow();
    await db.query("insert into app_heartbeats (name, at) values ('monitor', now()) on conflict (name) do update set at = excluded.at");
  });
});

describe("0031 evm trades", () => {
  it("accepts native-coin trades and still rejects unknown quote kinds", async () => {
    const w = (await ingest("src-a", "evm1", "2026-12-01T00:00:00Z", "0x" + "ab".repeat(20), "base")).out_wallet_id;
    const add = "insert into wallet_trades (wallet_id, signature, block_time, side, token_mint, token_amount, quote_mint, quote_amount, quote_kind, provider) values ($1,$2,now(),'buy','0xt',1,'native',1,$3,'alchemy')";
    await db.query(add, [w, "s1", "NATIVE"]);
    await expect(db.query(add, [w, "s2", "ETH"])).rejects.toThrow();
  });
});

describe("removing a saved wallet or token", () => {
  it("cascades from the wallet and token tables, keeping append-only history rules out of the way", async () => {
    const address = "0x" + "d".repeat(40);
    const id = (await ingest("manual", "rm", "2026-12-01T00:00:00Z", address, "base")).out_wallet_id;
    await db.query("insert into user_notes (wallet_id, body) values ($1, 'n')", [id]);
    await db.query("insert into wallet_lifecycle_history (wallet_id, to_state, reason_code, actor) values ($1,'investigating','first_evaluation','system')", [id]);
    await db.query("delete from wallets where id=$1", [id]);
    const left = await db.query<{ n: number }>("select (select count(*) from user_notes where wallet_id=$1)::int + (select count(*) from discovery_events where wallet_id=$1)::int n", [id]);
    expect(left.rows[0]!.n).toBe(0);
    const t = await db.query<{ id: string }>("insert into tokens (chain, address, source) values ('base', $1, 'manual') returning id", [address]);
    await db.query("delete from tokens where id=$1", [t.rows[0]!.id]);
    expect((await db.query<{ n: number }>("select count(*)::int n from tokens where id=$1", [t.rows[0]!.id])).rows[0]!.n).toBe(0);
  });
});

describe("Robinhood Chain (0032)", () => {
  it("accepts the new chain for wallets and tokens and still rejects unknown ones", async () => {
    const address = "0x" + "e".repeat(40);
    expect((await ingest("manual", "rh", "2026-12-02T00:00:00Z", address, "robinhood")).out_wallet_created).toBe(true);
    await db.query("insert into tokens (chain, address, source) values ('robinhood', $1, 'manual')", [address]);
    await expect(db.query("insert into tokens (chain, address, source) values ('nochain', $1, 'manual')", [address])).rejects.toThrow(/check constraint/);
    const left = await db.query<{ n: number }>("select count(*)::int n from pg_constraint where contype='c' and pg_get_constraintdef(oid) like '%''bnb''%' and pg_get_constraintdef(oid) not like '%robinhood%'");
    expect(left.rows[0]!.n).toBe(0);
  });
});

describe("Stored chain reads (0033)", () => {
  it("keeps one result per kind, chain and address and rejects unknown kinds", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'base', '0xt', $2, now()) on conflict (kind, chain, address) do update set data = excluded.data";
    await db.query(save, ["evm_launch", '{"n":1}']);
    await db.query(save, ["evm_launch", '{"n":2}']);
    const r = await db.query<{ data: { n: number } }>("select data from analysis_snapshots where address='0xt'");
    expect(r.rows).toEqual([{ data: { n: 2 } }]);
    await expect(db.query(save, ["other", "{}"])).rejects.toThrow(/check constraint/);
  });
});

describe("GoPlus snapshots (0034)", () => {
  it("accepts the new kind and still rejects unknown ones", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'base', '0xg', '{}', now())";
    await db.query(save, ["goplus"]);
    await expect(db.query(save, ["nonsense"])).rejects.toThrow(/check constraint/);
  });
});

describe("Explore snapshots (0035)", () => {
  it("accepts the three new kinds, on Solana too, and still rejects unknown ones", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'solana', 'explore', '{}', now())";
    for (const kind of ["links", "trades", "sol_buyers"]) await db.query(save, [kind]);
    await expect(db.query(save, ["elsewhere"])).rejects.toThrow(/check constraint/);
  });
});

describe("Momentum snapshots (0036)", () => {
  it("accepts the new kind and keeps the earlier ones", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'ethereum', 'feed', '{}', now())";
    for (const kind of ["momentum", "links"]) await db.query(save, [kind]);
    await expect(db.query(save, ["pumps"])).rejects.toThrow(/check constraint/);
  });
});

describe("Holder snapshots (0037)", () => {
  it("accepts the holders kind, on Solana too", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'solana', 'mint', '{}', now())";
    await db.query(save, ["holders"]);
    await db.query(save.replace("'solana'", "'solana'"), ["momentum"]);
    await expect(db.query(save, ["whales"])).rejects.toThrow(/check constraint/);
  });
});

describe("Cross-network snapshots (0038)", () => {
  it("accepts the cross_chain kind and keeps the earlier ones", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'base', 'token', '{}', now())";
    for (const kind of ["cross_chain", "holders"]) await db.query(save, [kind]);
    await expect(db.query(save, ["bridges"])).rejects.toThrow(/check constraint/);
  });
});

describe("Solana token check snapshots (0039)", () => {
  it("accepts the sol_risk kind and keeps the earlier ones", async () => {
    const save = "insert into analysis_snapshots (kind, chain, address, data, observed_at) values ($1, 'solana', 'mint', '{}', now())";
    for (const kind of ["sol_risk", "cross_chain"]) await db.query(save, [kind]);
    await expect(db.query(save, ["nothing"])).rejects.toThrow(/check constraint/);
  });
});

describe("Smart-money perpetual positions (0040)", () => {
  const T = "0x" + "a".repeat(40);
  it("stores traders, positions, events and history, and removes them together", async () => {
    await db.query("insert into perp_traders (address, source) values ($1, 'leaderboard')", [T]);
    await db.query("insert into perp_positions (address, coin, side, size, position_value, first_seen_at, updated_at) values ($1,'BTC','long',1,100000,now(),now())", [T]);
    await db.query("insert into perp_events (address, coin, kind, observed_at) values ($1,'BTC','opened',now())", [T]);
    await db.query("insert into perp_history (address, observed_at, account_value, total_notional, margin_used, positions) values ($1, now(), 1, 1, 1, '[]')", [T]);
    await expect(db.query("insert into perp_positions (address, coin, side, size, position_value, first_seen_at, updated_at) values ($1,'ETH','flat',1,1,now(),now())", [T])).rejects.toThrow(/check constraint/);
    await expect(db.query("insert into perp_traders (address, source) values ('0xABC', 'manual')")).rejects.toThrow(/check constraint/);
    await expect(db.query("insert into perp_events (address, coin, kind, observed_at) values ($1,'BTC','moved',now())", [T])).rejects.toThrow(/check constraint/);
    await db.query("delete from perp_traders where address = $1", [T]);
    for (const t of ["perp_positions", "perp_events", "perp_history"]) expect((await db.query(`select 1 from ${t}`)).rows).toHaveLength(0);
  });
});

describe("Bitcoin tracking (0041)", () => {
  const W = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
  const T = "a".repeat(64);
  it("stores wallets, transactions and balances, and removes them together", async () => {
    await db.query("insert into btc_wallets (address, label, category) values ($1, 'Satoshi era', 'whale')", [W]);
    await db.query("insert into btc_txs (address, txid, confirmed, in_sats, out_sats, net_sats, direction, first_seen_at) values ($1,$2,true,5,0,5,'in',now())", [W, T]);
    await db.query("insert into btc_balances (address, observed_at, balance_sats) values ($1, now(), 5)", [W]);
    await expect(db.query("insert into btc_wallets (address, label, category) values ('1111111111111111111111', 'x', 'bank')")).rejects.toThrow(/check constraint/);
    await expect(db.query("insert into btc_txs (address, txid, confirmed, in_sats, out_sats, net_sats, direction, first_seen_at) values ($1,'nope',true,1,0,1,'in',now())", [W])).rejects.toThrow(/check constraint/);
    await db.query("delete from btc_wallets where address = $1", [W]);
    for (const t of ["btc_txs", "btc_balances"]) expect((await db.query(`select 1 from ${t}`)).rows).toHaveLength(0);
  });
});

describe("Perp trader name source (0042)", () => {
  it("accepts user, auto and none, and refuses anything else", async () => {
    const a = "0x" + "c".repeat(40);
    await db.query("insert into perp_traders (address, source, label, label_source) values ($1, 'manual', 'Pal', 'user')", [a]);
    for (const s of ["auto", "none"]) await db.query("update perp_traders set label_source = $2 where address = $1", [a, s]);
    await expect(db.query("update perp_traders set label_source = 'guess' where address = $1", [a])).rejects.toThrow(/check constraint/);
    await db.query("delete from perp_traders where address = $1", [a]);
  });
});

describe("Token groups (0043)", () => {
  it("creates a group and links a token to it", async () => {
    const { rows: [g] } = await db.query<{ id: string }>("insert into token_groups (symbol, name) values ('USDC', 'USD Coin') returning id");
    const { rows: [t] } = await db.query<{ id: string; group_id: string | null }>(
      "insert into tokens (chain, address, symbol, status, source, group_id) values ('solana', 'USDCmintTest123', 'USDC', 'active', 'manual', $1) returning id, group_id",
      [g!.id],
    );
    expect(t!.group_id).toBe(g!.id);
    // Deleting the group sets token's group_id to null (ON DELETE SET NULL)
    await db.query("delete from token_groups where id = $1", [g!.id]);
    const { rows: [after] } = await db.query<{ group_id: string | null }>("select group_id from tokens where id = $1", [t!.id]);
    expect(after!.group_id).toBeNull();
    await db.query("delete from tokens where id = $1", [t!.id]);
  });
});
