// Onboard (or list) an app for the Factory stats API.
//   node scripts/add-app.mjs <app-id>            create a key for the app and update the live APP_KEYS secret
//   node scripts/add-app.mjs <app-id> --dry-run  show what would change, change nothing
//   node scripts/add-app.mjs --list              list the registered app ids (never prints keys)
//
// Keys live ONLY in ~/Documents/keys/factory-stats.env (override with STATS_ENV), as
//   <ID>_APP_KEY=<key the app ships with>      <ID>_KEY_SHA256=<its hash>      (ID = app id upper-case, "-" -> "_")
// The APP_KEYS secret is rebuilt from every *_KEY_SHA256 line, so adding an app can never drop another one.
// Re-running for an existing app is refused (a new key would break the shipped build): remove its lines yourself to rotate.
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const envPath = process.env.STATS_ENV ?? join(homedir(), "Documents/keys/factory-stats.env");
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const id = args.find((a) => !a.startsWith("--"));

const read = () => (existsSync(envPath) ? readFileSync(envPath, "utf8") : "");
const idsIn = (text) => [...text.matchAll(/^([A-Z0-9_]+)_KEY_SHA256=([0-9a-f]{64})$/gm)].map((m) => [m[1].toLowerCase().replace(/_/g, "-"), m[2]]);
const toVar = (appId) => appId.toUpperCase().replace(/-/g, "_");

if (args.includes("--list")) {
  console.log(idsIn(read()).map(([a]) => a).join("\n") || "(none)");
  process.exit(0);
}
if (!id || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) {
  console.error("usage: add-app.mjs <app-id>   (lower-case letters, digits, '-', max 40; use the Factory project id)");
  process.exit(2);
}
let text = read();
if (idsIn(text).some(([a]) => a === id)) { console.error(`'${id}' already has a key. Refusing to replace it (that would break the shipped app).`); process.exit(1); }

const key = randomBytes(24).toString("base64url");
const hash = createHash("sha256").update(key).digest("hex");
const v = toVar(id);
const map = Object.fromEntries([...idsIn(text), [id, hash]]);
console.log(`apps after this change: ${Object.keys(map).join(", ")}`);
if (dry) { console.log("dry run: nothing written, nothing deployed"); process.exit(0); }

// Secret first: if it fails, the env file stays untouched and nothing is half-registered.
const put = spawnSync("npx", ["wrangler", "secret", "put", "APP_KEYS"], { input: JSON.stringify(map), encoding: "utf8" });
if (put.status !== 0) { console.error("could not update APP_KEYS:\n" + (put.stderr || put.stdout)); process.exit(1); }
if (text && !text.endsWith("\n")) text += "\n";
writeFileSync(envPath, `${text}${v}_APP_KEY=${key}\n${v}_KEY_SHA256=${hash}\n`, { mode: 0o600 });
chmodSync(envPath, 0o600);
console.log(`registered '${id}'. Its key is in ${envPath} as ${v}_APP_KEY (never commit it, never paste it into chat).`);
