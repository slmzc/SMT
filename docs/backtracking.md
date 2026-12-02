# Backtracking campaigns (SMR-M9)

## Flow
1. Select up to 10 stored Solana tokens. **You** decide they were high performers; the app does not verify it.
2. extract: early buyers per token (resumable extraction; a finished stored extraction is reused at no cost).
3. Candidates: bought early in at least N source tokens (default 2), most repeated first, capped at the wallet maximum.
4. investigate: history refresh, outcome counts, then score v2 + lifecycle gates (SMR-M7). One rung per evaluation at most.

## Outcome counts (calculated)
Only tokens other than the source tokens are counted (the sources were picked as winners). successful / failed = realized FIFO result
above / below zero in every priced currency; everything else is unresolved. They are limited to the fetched history.

## Limits
Wallets 1-50 (default 20), campaign API calls 1-500 (default 100), 10 pages per token, 3 per wallet, 3 steps per run, 3 attempts per item.
The daily provider cap applies on top; scheduled runs use only the automation share. A run holds a 5-minute lease.
If a process dies mid-step, the reserved calls stay counted against the campaign (conservative).

## Scheduling
`POST /api/campaigns/tick` with the same cron-secret header as the other ticks. Drafts are never started automatically.

## Limitations
- Early buyers are "earliest observed" when launch was not reached; this is labelled per token and wallet.
- A stored extraction made with a smaller top-N is reused as it is.
- Outcome counts include no unrealized PnL. A result never indicates insider status.
