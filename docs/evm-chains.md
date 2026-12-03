# EVM chains (Ethereum, Base, BNB, Robinhood Chain)

## What works where (v0.7.30)
| Feature | Solana | EVM |
|---|---|---|
| Add wallet / token, search, details, supply | yes | yes |
| Holdings with names, amounts, estimated USD | yes | yes: 30 tokens listed, priced pools only |
| Trade history, timeline, realized and unrealized PnL | yes | yes |
| Relationship tracing, flow graph, relationship explorer | yes | yes: coin, wrapped coin and listed stablecoins between plain accounts |
| Clusters | yes | yes, one set of runs per chain |
| Buy radar | yes | basic: stored trades of followed wallets |
| Live monitoring, Telegram | yes (webhook and polling) | basic: 3 wallets per scheduled run |
| Early buyers, dev, winners | yes | basic: first 20 buyers; first 5 results |
| Token risk checks | yes | basic contract facts; no honeypot or holder test |
| Winning Wallets page | yes | yes, per chain, from stored trades of added / checked wallets; no main-wallet grouping or teams |
| Wallet profile page | yes | yes: one wallet per chain, no main-wallet grouping |
| Expandable graph | yes | no |
| Token icons | yes | when Alchemy or DexScreener has one, else a letter |
| Signal results, automatic token / wallet discovery, campaigns, backtesting | yes | no |
| Name service (.sol / ENS) | .sol | no |

## Robinhood Chain
Chain ID 4663, gas in ETH, explorer robinhoodchain.blockscout.com, Alchemy `robinhood-mainnet`, DexScreener `robinhood`,
public RPC rpc.mainnet.chain.robinhood.com (rate limited). Needs migration 0032 and, in the Alchemy app, the network enabled.
Listed stablecoin: USDG only (no verified USDC address). Taken from public documentation; not verified against the live chain.

## Relationship tracing: limits
- Only plain accounts are linked. Contracts (pools, routers, bridges, smart-contract wallets) are left out; EIP-7702
  accounts are kept. At most 80 new counterparties are checked per wallet; the rest make the history "partial".
- Other tokens are ignored because any contract can emit a transfer naming someone else's address.
- "First funding" is never claimed: money from contracts and internal transfers cannot be seen.
- No built-in exchange labels exist for EVM. Exchange hot wallets are plain accounts: add them under known entities.
- Thresholds: dust 0.0005 ETH / 0.002 BNB, link at 0.01 ETH / 0.05 BNB or 3 transfers. Stablecoins under 1 are ignored.

## Holdings, names and icons
Names and icons are stored per chain in `token_identities`; they come from DexScreener, then Alchemy token metadata, then
the token contract's own symbol()/name() (no icon). Names are not verified (look-alikes are
marked). USD is an estimate from a pool holding at least $1,000; anything else shows "no price".

## EVM analysis and monitoring: limits
- Early buyers read at most 2,000 first transfers. The pool is DexScreener's pair address, else guessed (labelled in the UI);
  pools held in a shared manager contract (Uniswap v4) rely on that guess and can be wrong.
- Early buyers, the result check and the contract checks are saved in `analysis_snapshots` (migration 0033) and shown
  with their read time. They are read again only with "Search again"; within 5 minutes that can return the cached read.
  Without the migration the result is shown but marked "Not saved". Demo results are never saved to a database.
- A token traded for ETH/BNB is judged from 0.02 native coin of cost; stablecoin trades keep the USD rule.
- A shared funder is an inference. Funding through contracts or internal transfers is not followed.
- Monitoring follows the Live Activity pause switch. The scheduled run stops once the chain's total use reaches the
  automation share of the cap. The first read of a wallet sends no message; only trades under 24 hours old are sent.
  With many followed wallets each one is checked rarely. The overlap guard covers one server instance only.

## Keys (server only)
`ALCHEMY_API_KEY_ETH`, `ALCHEMY_API_KEY_BASE`, `ALCHEMY_API_KEY_BNB`, `ALCHEMY_API_KEY_ROBINHOOD`; `ALCHEMY_API_KEY` is the fallback for a chain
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

## Winners and cluster coins (v0.7.30)
- EVM winners are calculated on the page from the stored trades of up to 200 active wallets per chain (50 listed). No
  records are written; a wallet appears only after its trade history has been read.
- Cluster coins come from token analyses (up to 2,000 discovery records per kind; saved EVM early buyers of up to 50
  tokens per chain) and, for the first 12 clusters, members' stored trades and token links. A tie is a stored record,
  not evidence that the members acted together.

## Market data providers (v0.7.31)
- Order: DexScreener, then GeckoTerminal for tokens without a price or icon, then Alchemy Prices for EVM tokens no listing
  knows. Each can be switched off under Settings → Data providers. `SMR_MARKET_PROVIDER=none` still turns market data off.
- GeckoTerminal (keyless): at most 8 requests a minute per server instance and two per lookup, so large lists fill in over
  later visits. Also used for Solana token names, icons and market pairs.
- Alchemy Prices: one request (25 tokens) counted in the chain's daily budget. It gives no liquidity figure, so these values
  are labelled and left out of holdings totals and unrealized PnL.
- GoPlus (keyless): EVM token report on the token page, saved in `analysis_snapshots` (migration 0034), re-read only with
  "Search again". "unknown" means not reported. Not a safety verdict; false positives have been reported. No Solana report.
- Not verified against any live service. Assumed from documentation or unverified: response shapes, the image hosts allowed
  for GeckoTerminal icons, Alchemy's `robinhood-mainnet` price network and GoPlus coverage of chain 4663.
