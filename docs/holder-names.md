# Naming exchanges and pools (v0.7.39)

## What the Big holders list does now
Holders are split into **Exchanges and pools** (shown first, always all of them) and **Other holders** (only the first N, N from *Settings → Early buyer extraction → Big holders to list besides exchanges and pools*, default 10). Early buyers on the Explore token page are split the same way (*Early buyers to list…*, default 20).

## Where a name comes from (each row says which)
1. **A name the app already holds**: built-in (Raydium AMM v4 / CPMM vault authorities, Jupiter, Orca …), imported labels (Relationships → Labels), earlier automatic names, or your own edit. The strongest source wins; yours always wins.
2. **Pool address**: DexScreener lists the holder's address as a pair of this token → "Uniswap v3 pool (WETH)" (EVM pools hold their tokens at the pair address; on Solana this matches pools whose owner is the pair account, such as bonding curves; most Raydium/Orca pools are covered by the built-in authorities above).
3. **Source tag**: the holder list's own tag (GoPlus, EVM). Text naming an exchange / bridge / pool / locker puts the holder in the exchanges-and-pools group; other text is only shown as a name.
4. A contract with no name is shown as "unnamed contract" in the first group.
Exchange hot wallets are **not guessed**: an exchange is named only when a source says so (tag or an imported label list).

## Saved automatically
Names from (2) and (3) are saved as labels (`source = smr-auto-holders`, lowest rank "external", confidence 0.8 pool address / 0.65 tag, with the evidence text and history). Saved infrastructure labels count as known entities, so later views show the **name instead of the address** and wallet discovery leaves them out. Nothing is saved when the address already has an active label from another source, or when an automatic label for it exists, **including a retracted one: a name you removed does not come back**.

## Edit or remove
"edit name" under each holder: give your own name and kind (saved as a *manual* label, which outranks the automatic one) or "Remove name" (retracts the automatic/own name from this list; history is kept; built-in and imported labels are not touched). All labels and their history are also on Relationships → Labels.

## How many are saved
The saved holders result keeps every exchange/pool and only the first N other holders (the rest are counted as "left out"). Changing N later applies to the display at once; to save more, use "Search again". Limits of the source still apply: Solana reads the 20 largest token accounts, GoPlus lists 10 holders, so after the exchanges and pools are taken out fewer than N may remain. Early-buyer reads are not shortened; only the list shown is.

## Every address has a profile
Each name/address in these lists links to Explore, which opens a profile for any address (wallet, token, contract, pool, exchange), saved or not. The Explore header shows the stored name and kind of an address.

## Limits
- Names are claims by their source, not proof; an exchange label from a tag can be wrong.
- DexScreener pool matching needs the token to be listed there; one request per read (cached 5 minutes).
- Early buyers are named from stored names only (no pool lookup).
- Not verified against live DexScreener/GoPlus/Supabase in this build.
