# Explore (v0.7.33)

`/explore` opens any Solana, `.sol` or EVM address without adding it to your lists, and follows its links from one
address to the next. The path walked is kept in the URL (`trail`, at most 8 stops).

| What | When it is read | Cost (estimate) |
|---|---|---|
| Solana wallet: coin, up to 40 holdings, one page of swaps | on opening | about 5 Helius calls, reused for 5 minutes |
| Token facts (market, supply) | on opening | keyless market lookup; supply as elsewhere |
| EVM holdings | on opening | as on the EVM profile |
| Connected addresses and transfer history (one read) | button | Solana 1 call; EVM about 4 |
| Recent EVM trades | button | up to about 25 |
| Early buyers | button | Solana 2 calls; EVM as on the token page |
| Risk checks | button | Solana 2; EVM about 3 plus GoPlus |

Connections, trades and early buyers are stored in `analysis_snapshots` (migration 0035) so going back costs nothing.
"Without saving" means not added to your wallets or tokens; these snapshots and the token name cache are stored.

## Limits
- Connections come from recent transfers only (one page); older ones are not read.
- A transfer is not proof of common ownership. Token-only and dust links are folded away as weak links.
- On EVM only the chain coin and the app's verified coins / stablecoins are counted: other contracts can fake transfers.
- There is no list of current holders.
- Solana early buyers read two pages; when the launch is not reached the page says so.
- Not verified against live Helius, Alchemy or Supabase from the build environment.
- Links between Explore pages are full page loads: client-side navigation between them sometimes did not apply in tests.

## History
- The start page lists the last 30 addresses explored; it is kept only in the browser (`localStorage`).
- Transfer history shows up to 100 coin / verified-coin movements and 100 other-token movements from the same read as
  the connections. Results stored before v0.7.35 have none until read again.
