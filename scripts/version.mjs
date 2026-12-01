#!/usr/bin/env node
// SMIA version manager. The version lives in ONE place per package (package.json) and all of them must match.
//   node scripts/version.mjs check          -> verify package.json files, lockfile and CHANGELOG agree (runs in CI)
//   node scripts/version.mjs set 0.4.0      -> write the version to every package.json + package-lock.json
//   node scripts/version.mjs show           -> print the current version
// Scheme (docs/VERSIONING.md):  0.<milestone>.<patch>   e.g. 0.3.0 = milestone M3 complete, 0.3.1 = fix on top of M3.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["package.json", "apps/web/package.json", "packages/shared/package.json"];
const LOCK_KEYS = ["", "apps/web", "packages/shared"];
const SEMVER = /^\d+\.\d+\.\d+$/;

const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const write = (p, o) => writeFileSync(join(root, p), JSON.stringify(o, null, 2) + "\n");

function changelogVersions() {
  const text = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  return [...text.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]);
}

function problems() {
  const out = [];
  const versions = FILES.map((f) => [f, read(f).version]);
  const main = versions[0][1];
  for (const [f, v] of versions) {
    if (!SEMVER.test(String(v))) out.push(`${f}: "${v}" is not MAJOR.MINOR.PATCH`);
    if (v !== main) out.push(`${f}: version ${v} differs from root ${main}`);
  }
  const lock = read("package-lock.json");
  for (const k of LOCK_KEYS) {
    const v = lock.packages?.[k]?.version;
    if (v !== main) out.push(`package-lock.json["${k}"]: version ${v} differs from root ${main}`);
  }
  if (lock.version !== main) out.push(`package-lock.json: top-level version ${lock.version} differs from root ${main}`);
  const log = changelogVersions();
  if (log[0] !== main) out.push(`CHANGELOG.md: newest entry is ${log[0] ?? "missing"}, expected ${main}`);
  return { main, out };
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "show") {
  console.log(read("package.json").version);
} else if (cmd === "check") {
  const { main, out } = problems();
  if (out.length) {
    console.error("Version check FAILED:\n - " + out.join("\n - "));
    process.exit(1);
  }
  console.log(`OK: version ${main} is consistent (package.json x${FILES.length}, package-lock.json, CHANGELOG.md).`);
} else if (cmd === "set") {
  if (!arg || !SEMVER.test(arg)) {
    console.error("Usage: node scripts/version.mjs set <MAJOR.MINOR.PATCH>");
    process.exit(2);
  }
  for (const f of FILES) {
    const o = read(f);
    o.version = arg;
    write(f, o);
  }
  const lock = read("package-lock.json");
  lock.version = arg;
  for (const k of LOCK_KEYS) if (lock.packages?.[k]) lock.packages[k].version = arg;
  write("package-lock.json", lock);
  console.log(`Version set to ${arg}. Now add a "## [${arg}] - YYYY-MM-DD" entry to CHANGELOG.md, then run: npm run version:check`);
} else {
  console.error("Usage: node scripts/version.mjs <show|check|set X.Y.Z>");
  process.exit(2);
}
