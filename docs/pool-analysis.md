# Pool analysis

Shown on the saved token page and on the Explore token page (EVM networks). Everything is an observed figure, not a safety verdict.

## From stored market readings (no provider call)
- **Liquidity change**: newest reading against the highest reading of the last 24 hours. A fall of 50% or more is "fell sharply", 20% or more "fell", a rise of 100% or more over the lowest reading "grew sharply". Readings come from different times (and possibly sources), so this is a prompt to look, not proof that liquidity was removed.
- **Trading health**: 24h buy and sell TRANSACTION counts of the market source's best pool (not wallets) and volume / liquidity. Flags: buys only, mostly sells, mostly buys, volume far above liquidity (20x), almost no trading, thin pool (under $5,000).

## Read from the chain (Alchemy, within the daily cap, cached 5 minutes, about 90 calls)
1. **Pool search**: `PairCreated` (v2) and `PoolCreated` (v3) events of the known factories, filtered on the token as either side of the pair. This finds pools the market source misses. Scanned factories: Uniswap v2/v3 on Ethereum and Base, PancakeSwap v2/v3 on BNB Smart Chain (`FACTORIES` in `packages/shared/src/pool-analysis.ts`). Pools of any other factory are only seen when the market source lists them.
2. **Price from the pool itself**: v2 `getReserves`, v3 `slot0` sqrt price, in units of the pair token. The market source's pool is compared with its own native price (no USD conversion involved): within 5% is "matches".
3. **Value**: v2 pools whose pair token is the one the market source prices: twice the pair-token reserve. v3 pools show no value (concentrated liquidity).
4. **Gap to main pool**: price difference between pools with the same pair token.
5. **Liquidity-token holders (v2 only, first 3 pools)**: total supply, balances of the burn addresses and of the first minters. Verdicts: burned, locked, burned or locked, held by one address (50% or more), spread, not enough read. The list of known lock contracts is empty for now, so a holder that is a contract is flagged "may be a lock: check it" and linked to Explore. v3 pools have position NFTs, not liquidity tokens.

## Limits
- Event, selector and factory constants are checked in tests (keccak) except the factory addresses, which were written from the factories' public documentation and not read live. A wrong address only means that factory's pools are not found.
- Not verified against a live provider in the build environment.
- Needs live mode, the chain's Alchemy key and daily budget; otherwise only the stored-readings part shows.
- Not covered yet: Solana pools (Raydium/Orca), Uniswap v4, automatic alerts on liquidity pulls, a lock-contract registry.

## The same coin on several networks
A saved token that you linked to other networks (Cross-chain group on the token page) shows **Pools on all linked networks**: one row per network (pools found, value of the pools that could be valued, price check, liquidity-token verdict) and the full Pool analysis of each network below it. Networks are read separately and each costs its own Alchemy budget (about 90 calls, cached 5 minutes). Prices are never compared across networks (each network has its own pair token); the only figure added up is the value of pools that could be valued. The link itself is yours: the app trusts the group you confirmed and does not guess.

## Notes from the first live read
- A v3 pool's value is now read from the pool's own token balances (token and pair token) when the pair token is the one the market source prices; otherwise the market source's figure is shown and labelled.
- A pool that is not from a scanned factory shows the factory it reports (`factory()`), so it can be identified.
- A factory search the provider refuses (block-range or result-size limits) is reported as such instead of "0 pools found".
- The liquidity-change reading shows minutes when the two readings are less than an hour apart.
