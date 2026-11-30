// Verifies the signed login proof (a JWT) that Cloudflare Access attaches to every request that passed its login.
// This is a second lock behind Access itself: if Access were ever misconfigured, an unsigned or foreign request still fails here.

export interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
export type JwksFetcher = (team: string, force: boolean) => Promise<Jwk[]>;
export interface AccessConfig { team: string; aud: string }

const TEAM = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;

function b64uBytes(s: string): Uint8Array {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "=".repeat((4 - (b.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const b64uJson = (s: string): unknown => JSON.parse(new TextDecoder().decode(b64uBytes(s)));

/** Returns the Access config only when both settings are present and well-formed; otherwise null (dashboard stays closed). */
export function accessConfig(env: { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string }): AccessConfig | null {
  const team = (env.ACCESS_TEAM_DOMAIN ?? "").trim().toLowerCase();
  const aud = (env.ACCESS_AUD ?? "").trim();
  return TEAM.test(team) && /^[0-9a-f]{32,128}$/i.test(aud) ? { team, aud } : null;
}

let cache: { keys: Jwk[]; at: number } | null = null;
let lastForce = 0;

/** Fetches Cloudflare's public signing keys for the team. Cached for an hour; an unknown key id triggers at most one refresh per 5 minutes. */
export const fetchJwks: JwksFetcher = async (team, force) => {
  const now = Date.now();
  if (cache && now - cache.at < 3_600_000 && !(force && now - lastForce > 300_000)) return cache.keys;
  if (force) lastForce = now;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) return cache?.keys ?? [];
  const body = (await res.json()) as { keys?: Jwk[] };
  cache = { keys: Array.isArray(body.keys) ? body.keys : [], at: now };
  return cache.keys;
};

export async function verifyAccessJwt(token: string | null, cfg: AccessConfig, getKeys: JwksFetcher, nowSec: number): Promise<boolean> {
  try {
    if (!token) return false;
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [h, p, sig] = parts as [string, string, string];
    const header = b64uJson(h) as { alg?: unknown; kid?: unknown };
    if (header.alg !== "RS256" || typeof header.kid !== "string") return false;
    const claims = b64uJson(p) as { iss?: unknown; aud?: unknown; exp?: unknown; nbf?: unknown };
    if (claims.iss !== `https://${cfg.team}`) return false;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(cfg.aud)) return false;
    if (typeof claims.exp !== "number" || claims.exp <= nowSec) return false;
    if (typeof claims.nbf === "number" && claims.nbf > nowSec + 60) return false;

    let jwk = (await getKeys(cfg.team, false)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await getKeys(cfg.team, true)).find((k) => k.kid === header.kid);
    if (!jwk || jwk.kty !== "RSA") return false;
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64uBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return false;
  }
}
