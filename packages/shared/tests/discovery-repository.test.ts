import { MemoryDiscoveryRepository, MemoryWalletRepository } from "../src";
import { runDiscoveryRepositoryContract } from "./discovery-contract";

const ADDRS = [
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
  "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK",
  "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG",
];

runDiscoveryRepositoryContract("MemoryDiscoveryRepository", async () => {
  const wallets = new MemoryWalletRepository();
  const repo = new MemoryDiscoveryRepository({ wallets });
  return {
    repo,
    makeWalletId: async (n, prov) =>
      (
        await wallets.ingestDiscovery({
          chain: "solana",
          address: ADDRS[n - 1]!,
          source: prov?.source ?? "test",
          reason: "fixture",
          ...(prov?.mint ? { metadata: { evidence: [{ mint: prov.mint, time: "2026-11-20T00:00:00.000Z" }] } } : {}),
        })
      ).walletId,
  };
});
