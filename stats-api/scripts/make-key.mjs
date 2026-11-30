// Prints a new random app key and its SHA-256 hash.
// The KEY goes into the app's build config (never into git). The HASH goes into the APP_KEYS secret.
import { createHash, randomBytes } from "node:crypto";
const key = randomBytes(24).toString("base64url");
console.log("app key (put in the app, keep private):", key);
console.log("sha256 (put in APP_KEYS secret):       ", createHash("sha256").update(key).digest("hex"));
