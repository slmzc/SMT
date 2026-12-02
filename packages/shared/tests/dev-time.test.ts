import { describe, expect, it } from "vitest";
import { DEV_SOURCE, detectCreator, devRecords, formatLKDate, formatLKDateTime, formatLKTime, syntheticAddress } from "../src";

describe("Sri Lanka time display", () => {
  it("shows DD/MM/YYYY | hh:mm am/pm at GMT+5:30", () => {
    expect(formatLKDateTime("2026-12-02T07:45:00Z")).toBe("02/12/2026 | 01:15 pm");
    expect(formatLKDateTime("2026-12-31T18:30:00Z")).toBe("01/01/2027 | 12:00 am");
    expect(formatLKDateTime("2026-03-05T06:30:00Z")).toBe("05/03/2026 | 12:00 pm");
    expect(formatLKDate("2026-12-01T20:00:00Z")).toBe("02/12/2026");
    expect(formatLKTime("2026-12-02T00:00:00Z")).toBe("05:30 am");
  });
  it("shows a dash for nothing or nonsense", () => {
    for (const v of [null, undefined, "", "not a date"]) expect(formatLKDateTime(v)).toBe("—");
  });
});

describe("token creator", () => {
  const mint = syntheticAddress("m");
  const tx = (feePayer: string, timestamp: number, extra: object = {}) => ({ signature: `s${timestamp}${feePayer.slice(0, 4)}`, feePayer, timestamp, ...extra });
  const dev = syntheticAddress("d"), buyer = syntheticAddress("b");

  it("is the fee payer of the first successful transaction", () => {
    const res = detectCreator([tx(buyer, 200), tx(dev, 100, { tokenTransfers: [{ mint, fromUserAccount: "" }] }), tx(buyer, 50, { transactionError: { x: 1 } })], mint, { launchReached: true });
    expect(res).toMatchObject({ address: dev, basis: "mint-transaction", at: new Date(100_000).toISOString() });
  });
  it("says the evidence is weaker when the first transaction does not show the creation", () => {
    expect(detectCreator([tx(dev, 100)], mint, { launchReached: true })?.basis).toBe("first-signer");
  });
  it("guesses nothing when the first transactions were not reached", () => {
    expect(detectCreator([tx(dev, 100)], mint, { launchReached: false })).toBeNull();
    expect(detectCreator([], mint, { launchReached: true })).toBeNull();
  });
  it("reads one record per token from stored events", () => {
    const ev = (address: string, m: string) => ({ address, walletId: "w", event: { source: DEV_SOURCE, seenAt: "2026-01-01T00:00:00Z", metadata: { mint: m, basis: "mint-transaction" } } });
    expect(devRecords([ev(dev, mint), ev(buyer, mint), ev(dev, "other")]).map((d) => [d.address, d.mint])).toEqual([[dev, mint], [dev, "other"]]);
  });
});
