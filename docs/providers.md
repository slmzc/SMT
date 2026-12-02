# Providers & Live Verification (`docs/providers.md`)

SMIA routes all external chain data behind provider interfaces (`packages/shared/src/providers.ts`).
No provider-specific logic lives in UI components.

## Helius Enhanced Transactions (`apps/web/src/lib/helius.ts`)

All endpoints use `GET https://api.helius.xyz/v0/addresses/{address}/transactions` with server-only `HELIUS_API_KEY`.
Errors never log or throw the request URL because the URL carries `api-key`.

### Semantics & Rate Limits
- Page size: `100` (`limit=100`), paginated backward via `before=<last.signature>`. SMR-M5: `fetchTokenSwapHistory(mint, { maxPages, before })` can start from a saved `before` and returns `nextCursor` (the signature to continue with; null once the end was reached or the last page had no signature). Resume semantics are fixture-tested only — verify with `probe-helius.mjs`.
- `reachedEnd = true` only when the provider returns `< 100` rows on a page without rate limiting.
- `HTTP 429` stops pagination cleanly and returns partial rows with `rateLimited = true, reachedEnd = false`.
- `HTTP 401` / `403` throws `ProviderError` (invalid/rejected key) — workers do not burn retry attempts on auth failures.

### Assumptions & Verification Status

| Capability | Milestone | Assumption in Code | Status |
|---|---|---|---|
| Wallet `type=SWAP` (`TradeHistoryProvider`) | M2 | `events.swap.{nativeInput,nativeOutput,tokenInputs,tokenOutputs}` with `rawTokenAmount.{tokenAmount,decimals}` | ⚠ **Unverified** against live API (fixture-tested only) |
| Wallet `type=TRANSFER` (`TransferHistoryProvider`) | M3 | `nativeTransfers[].{fromUserAccount,toUserAccount,amount}` (lamports) and `tokenTransfers[].{fromUserAccount,toUserAccount,mint,tokenAmount}` (decimal-adjusted) | ⚠ **Unverified** against live API (fixture-tested only) |
| Token mint `type=SWAP` (`TokenActivityProvider`) | M4.4 | Passing a **token mint address** to `/v0/addresses/{mint}/transactions?type=SWAP` returns swaps touching that mint, ordered newest-first (`desc`) | ⚠ **Unverified** against live API (fixture-tested only) |
| Ascending sort (`sort-order=asc`) | M4.4 | Not assumed in `HeliusProvider`. Because `fetchTokenSwapHistory` paginates newest-first, `early-buyers` requires `reachedEnd === true` to claim launch was reached; otherwise results MUST be labelled **`Earliest observed (launch not reached)`** | ⚠ **Unverified** — check with `probe-helius.mjs` |
| Token top holders (`LargeHolderProvider`) | M4.5 | Helius DAS JSON-RPC `getTokenAccounts` (`{ mint, limit }`) on `mainnet.helius-rpc.com` returns `{ result: { total, token_accounts: [{ address, owner, amount, decimals? }] } }`; sorted descending locally | ⚠ **Unverified** against live API (fixture-tested only) |

## Running the Local Live Probe

Run locally with your own key (never commit keys or paste URLs):

```bash
HELIUS_API_KEY=your-key node scripts/probe-helius.mjs --wallet <SOLANA_WALLET> --mint <TOKEN_MINT>
```

The script prints only HTTP status, item count, timestamp ordering, and object key names — never the API key or request URL.
Paste the observed summary (without keys/secrets) below once verified on a live key.

## M4.10d — Live verification status (manual checklist)

**Not run.** No live Helius key / Supabase project was used for this release candidate, so every line below is
**unverified**. Nothing in this file may be read as "verified" until a row is changed from `—` after a real run.

| Check | Result |
|---|---|
| `scripts/probe-helius.mjs` against a live key (shapes, ordering, mint query, `sort-order=asc`) | — unverified |
| Supabase migrations 0005–0010 applied in order; `/api/health` -> `database.status: ok` | — unverified |
| Small seed list (3–5 addresses) visible in `/radar/candidates` | — unverified |
| Small token scan (page cap 1–2) stays inside `provider_usage` cap | — unverified |
| Queue process (1–2 candidates): qualified / rejected reasons are sensible | — unverified |
| Two parallel claims never take the same candidate | — unverified |
| Tick: right secret 200, wrong 401, no secret configured 404, paused -> 0 provider calls | — unverified |
| Two parallel `reserve_provider_usage` calls never exceed the daily cap | — unverified |

Until then the verified/unverified split is: **verified** = behaviour covered by mock-provider and PGlite tests;
**unverified** = every assumption in the table above (wallet SWAP / TRANSFER shapes, token-mint SWAP query and ordering,
`sort-order=asc`, DAS `getTokenAccounts`) plus the Supabase adapter's real behaviour.


## SMR-M1 provider runtime and health

- Capabilities (`providers.ts`): token metadata, market/liquidity, wallet balances, labels, plus trade/transfer/token-activity/holders.
- `apps/web/src/lib/provider-registry.ts` is the only place that turns `SMR_*_PROVIDER` settings into adapters. Services receive interfaces only.
- Every adapter call goes through `ProviderRuntime`: cache (TTL + max entries), per-minute request limit, timeout, accounting. Errors are redacted (no keys/URLs).
- Health: `/providers` page, panel on `/radar/settings`, `/api/health` (`checks.providers`). Statuses: ok, degraded, down, idle (never called = unknown), disabled, unavailable.
- Settings (server env only): `SMR_TOKEN_METADATA_PROVIDER`, `SMR_MARKET_PROVIDER`, `SMR_WALLET_BALANCE_PROVIDER`, `SMR_LABEL_PROVIDER`, `SMR_CACHE_TTL_SECONDS`, `SMR_CACHE_MAX_ENTRIES`, `SMR_PROVIDER_TIMEOUT_MS`, `SMR_PROVIDER_MAX_RPM`, `SMIA_DAILY_API_CAP`.
- To add a vendor: implement the capability interface, add it in `buildProviders`, extend the setting enum in `env.ts`. No scoring/discovery change.
