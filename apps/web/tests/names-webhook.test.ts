import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MAIN_TAG, MemoryWalletRepository, syntheticAddress } from "@smia/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../src/${p}`, import.meta.url)), "utf8");
const SECRET = "w".repeat(32);

const state = vi.hoisted(() => ({ secret: undefined as string | undefined, inserted: [] as unknown[], followed: [] as { id: string; address: string; isSynthetic: boolean }[], repo: null as unknown }));
vi.mock("@/lib/repository", () => ({
  getConfig: () => ({ mode: "live", webhookSecret: state.secret, snsProxyUrl: "https://names.example" }),
  getRepository: async () => state.repo ?? { listWallets: async () => ({ items: [], pageCount: 0 }) },
  getWalletMonitorRepository: async () => ({ insertEvents: async (e: unknown[]) => (state.inserted.push(...e), { inserted: e.length }) }),
}));
vi.mock("@/lib/wallet-monitor", () => ({ followedWallets: async () => state.followed }));
vi.mock("@/lib/alerts", () => ({ beat: async () => {}, processSignals: async () => {}, recordMoves: async () => {} }));

const { POST } = await import("@/app/api/webhooks/helius/route");
const { SnsProxyProvider } = await import("@/lib/sns");

const post = (body: string, auth?: string) => POST(new Request("http://x/api/webhooks/helius", { method: "POST", headers: auth === undefined ? {} : { authorization: auth }, body }));
afterEach(() => { state.secret = undefined; state.inserted = []; state.followed = []; state.repo = null; });

describe("Helius webhook endpoint", () => {
  it("is off (404) without a secret, and refuses a wrong or missing one", async () => {
    expect((await post("[]", SECRET)).status).toBe(404);
    state.secret = SECRET;
    for (const auth of [undefined, "", "wrong", `${SECRET}x`]) expect((await post("[]", auth)).status).toBe(401);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects bodies that are not a transaction list", async () => {
    state.secret = SECRET;
    expect((await post("{", SECRET)).status).toBe(400);
    expect((await post("{}", SECRET)).status).toBe(400);
    expect((await post(`"${"a".repeat(2_000_001)}"`, SECRET)).status).toBe(413);
  });

  it("stores nothing for wallets nobody follows, and does not echo the secret", async () => {
    state.secret = SECRET;
    const res = await post(JSON.stringify([{ signature: "s", feePayer: "someone", timestamp: 1 }]), SECRET);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain(SECRET);
    expect(state.inserted).toHaveLength(0);
  });

  it("follows a wallet that a watched main wallet has just paid", async () => {
    state.secret = SECRET;
    const wallets = new MemoryWalletRepository();
    const main = syntheticAddress("wh-main"), child = syntheticAddress("wh-child");
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: main, source: "manual", reason: "t", dedupeKey: "m", seenAt: new Date().toISOString() });
    await wallets.addTag(walletId, MAIN_TAG, "user");
    state.repo = Object.assign(wallets, { listKnownEntities: async () => [] });
    const tx = { signature: "pay", timestamp: Math.floor(Date.now() / 1000), nativeTransfers: [{ fromUserAccount: main, toUserAccount: child, amount: 2e9 }] };
    expect((await post(JSON.stringify([tx]), SECRET)).status).toBe(200);
    expect(await wallets.findWallet("solana", child)).toMatchObject({ isMonitored: true });
  });

  it("is reachable without the page password (it has its own)", () => {
    expect(read("middleware.ts")).toContain("api/webhooks/helius");
  });
});

describe("SNS proxy provider", () => {
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("returns the owner, and null for a name nobody holds", async () => {
    const owner = "So11111111111111111111111111111111111111112";
    const f = answer(200, { s: "ok", result: owner });
    expect(await new SnsProxyProvider("https://names.example/", f).resolve("paul.sns")).toBe(owner);
    expect(f).toHaveBeenCalledWith("https://names.example/resolve/paul.sns", expect.anything());
    expect(await new SnsProxyProvider("https://names.example", answer(400, { s: "error", result: "Domain not found" })).resolve("nobody.sns")).toBeNull();
  });

  it("reports a broken or rate-limited service as an error, not as 'no such name'", async () => {
    for (const status of [429, 500, 503]) {
      await expect(new SnsProxyProvider("https://names.example", answer(status, {})).resolve("paul.sns")).rejects.toThrow(/Name service/);
    }
  });
});
