import pkg from "../../package.json";

/** Roadmap milestone this build completes. Update together with the version (docs/VERSIONING.md). */
export const MILESTONE = "M7";

/** Product name and the SMR 2.0 roadmap position of this build (see SMR_PROGRESS.md and lib/smr-milestones.ts). */
export const PRODUCT = "SMR 2.0";

/**
 * Sub-milestone in progress toward the NEXT milestone, e.g. "M4.4" (or just "M5", the form the step roadmap uses) while v0.3.0 is the released version.
 * Display only: the semver does not change until the milestone completes (docs/VERSIONING.md).
 * Set to null when a milestone is released (M4.10 -> 0.4.0). Must match a "### M4.x" heading under CHANGELOG [Unreleased].
 */
export const SUB_MILESTONE: string | null = null;

export interface VersionInfo {
  /** MAJOR.MINOR.PATCH from package.json (single source of truth). */
  version: string;
  /** Display form, e.g. "v0.3.0". */
  label: string;
  milestone: string;
  /** In-progress sub-milestone (e.g. "M4.4") or null. */
  subMilestone: string | null;
  /** Display form incl. sub-milestone, e.g. "v0.3.0 · M4.4". */
  fullLabel: string;
  commit: string | null;
}

export function getVersion(): VersionInfo {
  const sha = process.env.GITHUB_SHA || process.env.VERCEL_GIT_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || "";
  return { version: pkg.version, label: `v${pkg.version}`, milestone: MILESTONE, subMilestone: SUB_MILESTONE, fullLabel: SUB_MILESTONE ? `v${pkg.version} · ${SUB_MILESTONE}` : `v${pkg.version}`, commit: sha ? sha.slice(0, 7) : null };
}
