#!/usr/bin/env node
/**
 * Local-only Helius live probe (M4.4; also supports M2/M3 live-verification checkboxes).
 *
 * Reads HELIUS_API_KEY strictly from the environment. NEVER prints the API key or any full request URL.
 * Summarizes the JSON response shapes for:
 *   1) wallet SWAP query
 *   2) wallet TRANSFER query
 *   3) token mint SWAP query (unverified assumption: accepts mint address, newest-first)
 *   4) token mint SWAP ascending-order check (`sort-order=asc` support)
 *
 * Usage:
 *   HELIUS_API_KEY=... node scripts/probe-helius.mjs [--wallet <solana_addr>] [--mint <solana_mint>]
 */

const BASE = "https://api.helius.xyz/v0/addresses";
const DEFAULT_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const DEFAULT_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const apiKey = process.env.HELIUS_API_KEY?.trim();
if (!apiKey) {
  console.error("Missing HELIUS_API_KEY in environment. Set HELIUS_API_KEY and re-run locally.");
  process.exit(1);
}

const wallet = arg("--wallet", DEFAULT_WALLET);
const mint = arg("--mint", DEFAULT_MINT);

function keysOf(v) {
  return v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).sort() : [];
}

function summarize(label, status, body) {
  if (!Array.isArray(body)) {
    console.log(`\n=== ${label} ===`);
    console.log({ status, shape: typeof body, keys: keysOf(body) });
    return;
  }
  const timestamps = body.map((tx) => Number(tx?.timestamp)).filter((n) => Number.isFinite(n));
  let order = "single-or-empty";
  if (timestamps.length >= 2) {
    const desc = timestamps.every((t, i) => i === 0 || timestamps[i - 1] >= t);
    const asc = timestamps.every((t, i) => i === 0 || timestamps[i - 1] <= t);
    order = desc ? "newest-first (desc)" : asc ? "oldest-first (asc)" : "mixed";
  }
  const first = body[0] ?? null;
  const swap = first?.events?.swap ?? null;
  console.log(`\n=== ${label} ===`);
  console.log({
    status,
    count: body.length,
    order,
    topLevelKeys: keysOf(first),
    sampleType: first?.type ?? null,
    sampleSource: first?.source ?? null,
    hasSwapEvent: Boolean(swap),
    swapKeys: keysOf(swap),
    nativeInputKeys: keysOf(swap?.nativeInput),
    tokenInputKeys: keysOf(Array.isArray(swap?.tokenInputs) ? swap.tokenInputs[0] : null),
    tokenInputRawKeys: keysOf(Array.isArray(swap?.tokenInputs) ? swap.tokenInputs[0]?.rawTokenAmount : null),
    nativeTransferKeys: keysOf(Array.isArray(first?.nativeTransfers) ? first.nativeTransfers[0] : null),
    tokenTransferKeys: keysOf(Array.isArray(first?.tokenTransfers) ? first.tokenTransfers[0] : null),
  });
}

async function probe(label, address, params) {
  const url = new URL(`${BASE}/${encodeURIComponent(address)}/transactions`);
  url.searchParams.set("api-key", apiKey);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { nonJsonLength: text.length };
    }
    summarize(label, res.status, parsed);
  } catch (err) {
    // Never log err directly in case a runtime includes URL/query strings.
    console.log(`\n=== ${label} ===`);
    console.log({ status: "network-error", message: err instanceof Error ? err.name : "fetch failed" });
  }
}

await probe("1. Wallet SWAP (M2)", wallet, { type: "SWAP", limit: "5" });
await probe("2. Wallet TRANSFER (M3)", wallet, { type: "TRANSFER", limit: "5" });
await probe("3. Mint SWAP (M4.4)", mint, { type: "SWAP", limit: "5" });
await probe("4. Mint SWAP sort-order=asc check (M4.4)", mint, { type: "SWAP", limit: "5", "sort-order": "asc" });
