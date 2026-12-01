import { describe, expect, it } from "vitest";
import { buildClusters } from "../src/clusters";

describe("SMR-M10 clusters", () => {
  it("groups connected wallets into one cluster", () => {
    const clusters = buildClusters("solana", [
      { from: "A", to: "B" },
      { from: "B", to: "C" },
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.size).toBe(3);
  });
  it("separates disconnected components", () => {
    const clusters = buildClusters("solana", [
      { from: "A", to: "B" },
      { from: "C", to: "D" },
    ]);
    expect(clusters).toHaveLength(2);
  });
  it("never clusters through infrastructure or weak edges", () => {
    const clusters = buildClusters("solana", [
      { from: "A", to: "EXCHANGE", viaInfrastructure: true },
      { from: "B", to: "EXCHANGE", viaInfrastructure: true },
      { from: "C", to: "D", confidence: 0.1 },
    ]);
    expect(clusters).toHaveLength(0);
  });
  it("ignores self edges and singleton nodes", () => {
    const clusters = buildClusters("solana", [{ from: "A", to: "A" }, { from: "B", to: "B" }]);
    expect(clusters).toHaveLength(0);
  });
});
