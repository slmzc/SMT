# Wallet qualification lifecycle (SMR-M7)

States: **Discovered → Investigating → Emerging → Qualified → Elite**, plus **Watch**, **Rejected**, **Excluded**.
A state is a research classification under the current rules; it is not proof of smart-money status and not a prediction.

## Inputs (from score v2, `packages/shared/src/score-v2.ts`)
`score` (0–100), `confidence` (0–1), `maxTier` (highest tier the evidence supports) and `sampleResults` (completed outcomes).
`maxTier` comes from sample-size gates (defaults: 3 / 10 / 20 outcomes for Emerging / Qualified / Elite, and a sufficient sample) and the single-win guard
(one position supplying > 50% of positive realized profit blocks Elite; > 75% also blocks Qualified). Unknown concentration applies no cap and is reported.

## Automatic rules (`packages/shared/src/wallet-lifecycle.ts`, defaults)
| Rule | Default |
|---|---|
| Entry score: Emerging / Qualified / Elite | 40 / 60 / 80 |
| Hysteresis (points below entry before a score demotion) | 8 |
| Minimum confidence: Qualified / Elite | 0.40 / 0.60 |
| Automatic rejection | score < 20 **and** >= 10 completed outcomes |

- At most **one rung per evaluation** (a wallet cannot jump from Investigating to Elite).
- **Hysteresis** applies to the score only. Losing the evidence (tier cap or confidence) demotes immediately.
- Emerging falls to **Watch** when the score collapses or the sample gate is lost; Watch can recover to Emerging.
- `Rejected` and `Excluded` are never changed by automation; reopening is a user action.

## Manual override
User action + audit note (>= 10 characters). The state is **pinned**: automatic re-evaluation leaves it alone until the override is cleared (also needs a note and is recorded).
History (`wallet_lifecycle_history`) is append-only and stores actor, reason code, note and the score snapshot used.

## Configuration
Score weights/gates: `SMR_SCORE_V2_CONFIG` (JSON, see `.env.example`). Lifecycle thresholds are code defaults (`DEFAULT_LIFECYCLE_CONFIG`, validated by `validateLifecycleConfig`).
Changing weights creates a different model under the same `score-2` label: compare score history only within one configuration.
