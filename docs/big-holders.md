# Big holders (v0.7.36)

Shown on a saved token's page and on Explore token pages, beside Early buyers. Nothing is read until "Find big holders"
is pressed; the result is then kept (`analysis_snapshots`, kind `holders`, migration 0037, latest read per token) and
shown again free of charge. "Search again" replaces it.

| Chain | Source | Cost |
|---|---|---|
| Solana | `getTokenLargestAccounts` (20 token accounts) → owners → what each owner account is | 4 Helius calls |
| Ethereum, Base, BNB, Robinhood | GoPlus `token_security` holders (10 largest) | none (keyless; needs GoPlus switch ON) |

## Matching
Holders are compared with the stored early buyers of the same token. A match is marked "early buyer #n" in the holders
list, "big holder x%" in the early-buyer lists, and summarised (count and combined share). If early buyers were not read,
the page says so. A match is two observations side by side, not a reason.

## Limits
- A snapshot of balances at read time, not a history; only the latest read is kept.
- Solana: only the 20 largest token accounts. "Contract or pool" = the owner account belongs to a program; an owner that
  does not exist as an account is "unknown" (many pool authorities are like that). Names come from the app's known entities.
- EVM: only GoPlus's top 10, and their `is_contract` / lock / tag fields are taken as given. Robinhood coverage by GoPlus is unconfirmed.
- Pools, exchanges, vaults and team wallets are often the biggest holders; this is not a list of smart wallets.
- Not verified against live Helius or GoPlus from the build environment.
