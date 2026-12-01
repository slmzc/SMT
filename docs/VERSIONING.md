# Versioning

SMIA uses `MAJOR.MINOR.PATCH` where the **minor number tracks the roadmap milestone**:

| Version | Meaning |
|---|---|
| `0.<N>.0` | Milestone **M<N>** completed (acceptance criteria met, `npm run ci` green) |
| `0.<N>.<P>` | Patch: bug fix / doc / small improvement on top of M<N> (no new milestone scope) |
| `1.0.0` | M14 — production release |

Examples: `0.3.0` = M3 done · `0.3.1` = fix on M3 · `0.4.0` = M4 done.

## Where the version lives (single source of truth)
`package.json` (root) is authoritative. `apps/web/package.json`, `packages/shared/package.json` and `package-lock.json` must match.
The app reads it through `apps/web/src/lib/version.ts` and shows it:
- beside **SMIA** in the sidebar and the mobile header (e.g. `v0.3.0`; hover shows milestone, environment and commit),
- in the sidebar footer and in `GET /api/health` (`version`, `milestone`, `commit`).

## How to release
1. `node scripts/version.mjs set 0.4.0` — updates every package.json and the lockfile together.
2. Add a `## [0.4.0] - YYYY-MM-DD` section at the top of `CHANGELOG.md` (Added / Changed / Fixed / Known limitations).
3. Update `MILESTONE` in `apps/web/src/lib/version.ts` and `ROADMAP.md` if a milestone completed.
4. `npm run ci` — includes `npm run version:check` and a test that fails if anything disagrees.
5. Tag after merge: `git tag v0.4.0`.

Never edit a released CHANGELOG entry except to fix mistakes; add a new patch entry instead.

## Sub-milestones (in-progress display)
While a milestone is being built in stages (e.g. M4.1 – M4.10) the released version does not change. The header badge instead shows
the in-progress sub-milestone next to it: `v0.3.0` `M4.7` (each M4 stage moves it forward: M4.1 -> M4.10). It comes from `SUB_MILESTONE` in `apps/web/src/lib/version.ts`, is also in the
sidebar footer and in `GET /api/health` (`subMilestone`), and a test requires a matching `### M4.x` heading under `## [Unreleased]` in `CHANGELOG.md`.
At release (`0.<N>.0`) set `SUB_MILESTONE` back to `null`.
