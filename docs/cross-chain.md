# Other networks (cross-network view)

Added in v0.7.37. Shown on the saved token page and on the Explore token page (also for verified coins).

## What it does
Press **Find on other networks**. The app looks for the same coin on the other supported networks (Solana, Base, Ethereum, BNB, Robinhood) and, for every contract found, shows:
price, total liquidity of the pools where the token is the priced side, 24h volume, a liquidity level (deep / moderate / thin / very thin / none), a rough "a $1,000 swap moves the price by x%" figure, and the price difference against the deepest matched pool. The result is saved (`analysis_snapshots`, kind `cross_chain`, migration 0038); opening the page again costs nothing, **Search again** reads again. Each re-read appends a point (date, price gap, price and liquidity per network; last 30 kept) to the saved result, so a spread history builds up.

## How the same coin is matched (and what that proves)
| Matched by | Meaning | Compared? |
|---|---|---|
| verified list | both contracts are in `verified-coins.ts` under the same coin (USDbC counts as USDC) | yes |
| same address | the same address on another EVM chain; often the same deployment, not proven | yes |
| same name and symbol | anyone can copy both | yes |
| same symbol only | many unrelated tokens share a symbol | no |
| not on the verified list | the coin is verified and this contract has the same symbol but is not the verified one: probably an imitation | no |

A match is never proof of "the same coin". Only matched rows whose pools hold at least $5,000 enter the price comparison; the gap is highest vs lowest price among them. A gap above 25% is flagged as probably a different token or a stale pool.

## Calls
2 to 4 DexScreener requests (keyless): the token's own pairs, a symbol search, then one batch request for the candidate addresses (up to 12; for verified coins the verified counterparts are included). No Helius/Alchemy budget. Switched off with the DexScreener provider switch.

## Limits
- Prices are pool prices at the time of reading, from the deepest pool of each contract. Tokens that appear only as the quote side of a pool get no price from this view.
- Candidates come from DexScreener's symbol search, which returns a limited number of pools; a coin with many same-symbol tokens may miss a real counterpart. Coins that use a different symbol on another network (e.g. bridged variants) are not found, except through the verified list.
- The swap-impact figure assumes a constant-product pool with the whole pool value split evenly; concentrated-liquidity pools behave differently.
- The price gap is not a trading opportunity: bridge cost and time, fees, slippage beyond $1,000 and pool depth are not counted.
- Only the latest result plus the capped history is kept.
- Demo mode shows invented (synthetic) markets and saves nothing.
- Not verified against the live DexScreener service in this build.
