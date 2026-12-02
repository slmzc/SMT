# Consensus signals (SMR-M13)

## Inputs
Stored monitoring events (newest 500), wallets that are Qualified or Elite now, the latest cluster run, stored token screens.

## Rules (consensus-1)
- Window 360 min. At least 2 independent groups. A cluster (not dismissed) is one group.
- Votes per group: Elite 1.5, Qualified 1. moderate >= 3 votes; strong >= 4.5 votes and >= 3 groups; otherwise watch.
- A buyer that sold at least what it bought inside the window does not vote.
- confidence = min(1, votes / 5) x completeness x screen factor (pass 1, unknown 0.6, not screened 0.5, fail 0.2).
- completeness is reduced for: no cluster run (0.7), truncated query (0.8), monitoring gap (0.8), unpriced swaps (0.9).
- fail screen or confidence < 0.3 => level watch. A pass screen older than 24 h counts as unknown (manual overrides do not age).

## Lifecycle
active -> expired (too few buys left in the window) or withdrawn (wallet disqualified or sold). After closing: 720 min cooldown,
and only a newer buy can raise the mint again. One active signal per mint.

## Running
Press Recalculate on `/signals`, or schedule `POST /api/signals/tick` (cron-secret header) after the monitor tick.

## Limitations
Polling delay applies. Clusters are inference. Tokens are not screened automatically. Settings are constants. Not a recommendation.
