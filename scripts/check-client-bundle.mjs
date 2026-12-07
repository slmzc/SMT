// Acceptance check (M0): no private key/secret may appear in the client bundle.
// Scans .next/static for (a) values of secret env vars, (b) well-known secret patterns.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../apps/web/.next/static", import.meta.url));
if (!existsSync(root)) {
  console.error("No build found at apps/web/.next/static — run `npm run build` first.");
  process.exit(2);
}
const SECRET_ENV = ["SUPABASE_SERVICE_ROLE_KEY", "SMIA_ACCESS_PASSWORD", "HELIUS_API_KEY", "ALCHEMY_API_KEY", "ALCHEMY_API_KEY_ETH", "ALCHEMY_API_KEY_BASE", "ALCHEMY_API_KEY_BNB", "ALCHEMY_API_KEY_ROBINHOOD", "DUNE_API_KEY", "TELEGRAM_BOT_TOKEN", "SMIA_CRON_SECRET", "SMIA_WEBHOOK_SECRET", "COINGLASS_API_KEY"];
const needles = SECRET_ENV.map((k) => [k, process.env[k]]).filter(([, v]) => v && v.length >= 8);
const patterns = [
  [/SUPABASE_SERVICE_ROLE_KEY|HELIUS_API_KEY|ALCHEMY_API_KEY|TELEGRAM_BOT_TOKEN|SMIA_ACCESS_PASSWORD|SMIA_CRON_SECRET|COINGLASS_API_KEY/, "secret variable NAME referenced in client code"],
  [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, "JWT-like token"],
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, "Telegram bot token"],
  [/(seed phrase|mnemonic|private[_ ]key)\s*[:=]\s*["'][^"']{12,}/i, "private key / seed phrase literal"],
];
let files = 0;
const hits = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|css|map|html|json)$/.test(name)) {
      files++;
      const text = readFileSync(p, "utf8");
      for (const [k, v] of needles) if (text.includes(v)) hits.push(`${p}: value of ${k}`);
      for (const [re, label] of patterns) if (re.test(text)) hits.push(`${p}: ${label}`);
    }
  }
})(root);
if (hits.length) {
  console.error("SECRET EXPOSURE IN CLIENT BUNDLE:\n" + hits.join("\n"));
  process.exit(1);
}
console.log(`OK: scanned ${files} client files, no secrets found (${needles.length} secret env value(s) checked).`);
