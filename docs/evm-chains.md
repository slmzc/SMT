# EVM chains (v0.7.25)

## What works where (v0.7.27)
| Feature | Solana | Ethereum / Base / BNB |
|---|---|---|
| Add wallet / token, search, details, supply | yes | yes |
| Wallet balances, trade history, PnL | yes | yes |
| Early buyers, dev | yes | basic: first 20 buyers; dev = first mint receiver (inferred) |
| Winners | yes | basic: first 5 buyers' result on that token (not on the Winners page) |
| Money trail, clusters | yes | basic: first funding, native counterparties, shared first funder |
| Entity profile, graph | yes | no |
| Live monitoring, Telegram alerts | yes | basic: followed wallets, 3 per scheduled run |
| Radar, signal results, automatic discovery | yes | no |
| Token risk checks | yes | basic contract facts; no honeypot or holder test; qualification risk stays unknown |

## EVM analysis and monitoring: limits
- Early buyers read at most 2,000 first transfers. The pool is DexScreener's pair address, else guessed (labelled in the UI);
  pools held in a shared manager contract (Uniswap v4) rely on that guess and can be wrong.
- Results are computed on demand and cached in memory for 5 minutes; early buyers are not stored in `token_early_buyers`.
- A shared funder is an inference. Funding through contracts or internal transfers is not followed.
- Monitoring follows the Live Activity pause switch. The scheduled run stops once the chain's total use reaches the
  automation share of the cap. The first read of a wallet sends no message; only trades under 24 hours old are sent.
  With many followed wallets each one is checked rarely. The overlap guard covers one server instance only.

## Keys (server only)
`ALCHEMY_API_KEY_ETH`, `ALCHEMY_API_KEY_BASE`, `ALCHEMY_API_KEY_BNB`; `ALCHEMY_API_KEY` is the fallback for a chain
without its own. There is no automatic rotation between keys. Each network must be enabled for the Alchemy app.
Requests are counted per chain (`alchemy:<chain>`) against the same daily cap value as Helius, in separate counters.

## How a trade is read (calculated, not observed)
`alchemy_getAssetTransfers` for both directions, grouped by transaction. A trade needs exactly one token moving one
way and exactly one payment (native coin, wrapped native, or a listed stablecoin) moving the other way.
Native-coin results are kept as `NATIVE` (ETH or BNB), never summed with SOL, and are not converted to USD.

## Assumptions not verified against the live service
- Which networks return `internal` transfers and `metadata.blockTimestamp`: the adapter retries without them and
  looks up block times (at most 100 blocks per refresh; older trades without a time are reported unparsed).
- Without `internal` transfers, a sale paid in the native coin looks like a token sent away and is not counted.
- Gas, token transfer taxes, relayed and smart-account transactions are not modelled.
- When one direction is cut off by the page limit, older blocks are dropped from both so no half swap is read.

## Public RPC fallback and removal (v0.7.27)
- Supply / decimals fall back to keyless public endpoints (publicnode for Ethereum, mainnet.base.org, bsc-dataseed.bnbchain.org,
  api.mainnet-beta.solana.com). They are rate limited with no guarantee; not verified from the deployment.
- Removing a wallet or token is permanent. Wallet rows cascade; relationship evidence keyed by address stays. A token held by a
  reverse-trace campaign is kept. Discovery can add a removed entry again.
