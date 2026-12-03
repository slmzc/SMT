# Verified coins (v0.7.32)

`packages/shared/src/verified-coins.ts` holds coin contracts that were checked against a published page on 2026-12-03.
Each entry stores that page. "Verified" means the address is the coin it names; it is not a safety rating.

| Chain | Coins |
|---|---|
| Solana | USDC, USDT, PYUSD, EURC, wSOL |
| Ethereum | USDC, USDT, DAI, PYUSD, EURC, WETH |
| Base | USDC, EURC, USDbC (bridged), WETH |
| BNB Smart Chain | USDT and USDC (Binance-Peg, not the original issuer's), WBNB |
| Robinhood Chain | USDG, WETH |

## Strength of the sources
Issuer or chain documentation: Circle, Tether, Paxos, Robinhood, Base, BNB Chain, MakerDAO, ethereum.org, Solana.
Weaker: the two Binance-Peg entries rest on BscScan's "Binance-Peg" label (a block explorer, not Binance's own page).
The USDbC page (Coinbase help) explains the token; the address itself was matched on third-party pages.

## Left out on purpose
USDG on Ethereum and Solana, USDS, bridged USDT on Base, WBTC, cbBTC: not checked against a source in this release.

## Effect on analysis
- Verified coins are money, not investments: they are left out of cluster coins and winning-wallet results.
- Trade reading (PnL) is unchanged: only `EVM_STABLES` counts as a US-dollar payment. EURC is never treated as USD,
  and PYUSD does not count as a payment either.
- A token using a well-known symbol with an unlisted address is marked "look-alike".

## Adding a coin
Add one `coin(...)` line with its source page; run the tests.
