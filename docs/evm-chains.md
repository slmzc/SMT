# EVM chains (v0.7.25)

## What works where (v0.7.26)
| Feature | Solana | Ethereum / Base / BNB |
|---|---|---|
| Add wallet / token | yes | yes |
| Search an unsaved address | yes | yes (per chain: market, or balances) |
| Token details, market, total supply | yes | yes |
| Wallet balances, trade history, PnL | yes | yes |
| Early buyers, winners, dev | yes | no |
| Money trail, clusters, entity profile, graph | yes | no |
| Live monitoring, radar, alerts, signal results | yes | no |
| Token risk checks | yes | no (shown as unknown) |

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
