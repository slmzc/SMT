# Alerts, signal results and watching status (v0.7.19)

## Switch
Alerts are **OFF by default**. They send only when (1) `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set on the server and
(2) the switch on `/alerts` is ON. The switch is stored with the settings (key `alertsEnabled`, in the change history).
Only signals first seen while ON are sent; there is no backlog. A message that Telegram refuses is not retried.

## What is a signal
- Buy: 2+ independent followed wallets hold a token bought in the last 6 h, newest buy under 60 minutes old.
- Sell: any followed wallet sold it, newest sale under 60 minutes old.
- Linked wallets count once. The same token is recorded again within 6 h only when more wallets join (up to 3+).
- Thresholds for *sending* and "leave fast bots out" are on the Settings page (Alert rules).
- Token moved without a sale: only from pushed (webhook) transactions the wallet paid for itself.

## Results
Signals are recorded whether alerts are ON or OFF. Price (DexScreener, deepest pool) is read at signal time and again once
1 h / 24 h / 7 d have passed. A reading later than the grace time (30 min / 6 h / 24 h) is marked **missed** and never filled in.
Missed readings include tokens that disappeared, so summaries can look better than reality. Fees and slippage are not counted.

## When it runs
After each monitoring run, after a webhook push with new trades, and on each `/api/jobs/tick` call. With no scheduler,
no webhook and no open page, nothing is recorded, measured or sent.

## Estimates and weak clues
- "Market cap at first buy" = price paid × total supply. SOL is converted at **today's** SOL price.
- Token warnings (mint/freeze authority, top-10 share) are observed fields; no warning does not mean safe. Top accounts may include the pool.
- "Fast bot" = median hold under 1 minute over at least 3 tokens in stored trades.
- Exchange matching: one unambiguous send of a similar amount (97-100%) within 6 h. It needs the exchange to be marked as
  `exchange` on the Relationship Explorer page and stored transfers into it; there is no built-in exchange list. Weak clue only.

## Requirements and limits
Migration `0030_signal_tracking.sql` (without it nothing is recorded or sent). Radar risk checks use 2 Helius calls per token,
cached 30 minutes, at most 6 tokens. Telegram, DexScreener, Helius and Supabase paths are **not verified against the live services**.
