# Bitcoin wallets (v0.7.42)

Follow Bitcoin addresses you name and see every inflow and outflow.

- **Source.** Public Esplora API as served by mempool.space (`/address/:a`, `/address/:a/txs`, `/v1/prices`). No key; shared public rate limits.
- **Address check.** Mainnet only, with checksum: legacy (`1…`), script (`3…`), native SegWit (`bc1q…`), Taproot (`bc1p…`).
- **Who owns an address** is only what the user writes (name and type: whale, institution, exchange, miner, personal, other). The app does not guess owners.
- **Per transaction.** Paid to the address, spent from it, net (change returning to the same address is already taken off), fee, confirmation, the biggest counterparties, and a "batch" flag when there are many inputs or outputs.
- **Flows.** 24h / 7d / 30d inflow, outflow and net per type, counted from when the app first saw each transaction. A transfer between two followed wallets is counted on both sides.
- **Stored (migration 0041).** `btc_wallets`, `btc_txs` (never rewritten except confirmation), `btc_balances` (a point whenever the balance changes).
- **Run.** Scheduler job `bitcoin` (every 10 minutes, live mode) or "Check now". At most 30 wallets per run, least recently read first.
- **Alerts.** Telegram, off by default: Alerts ON plus the separate Bitcoin switch; smallest amount in Settings (default 10 BTC).

## Limits
- The first reading of a wallet is a starting point: its recent history is stored but nothing is alerted.
- Only the newest page of transactions is read per check (up to 3 pages when all are new), so a very busy wallet may lose transactions between two checks; its balance stays right.
- Not verified against the live explorer from the build sandbox. The explorer's rate limit can slow many wallets.
- BTC-only. No tokens, no price-impact or "buy/sell" meaning. Exchange or institution names are not built in, because no verified list is bundled.

## Entities (v0.7.43)
Wallets with the same name form one entity card (total value, address count, portfolio row). Counterparties that are followed wallets are shown by name; any other counterparty has a "name it" link that pre-fills the add form. No owner is ever guessed.

## Several addresses of one entity (v0.7.45)
The add form takes one or many addresses (one per line, commas or spaces also work) with one name and type; all of them form one entity card. "Add more addresses to this entity" on a card does the same for an existing entity. Invalid entries are skipped and counted.
