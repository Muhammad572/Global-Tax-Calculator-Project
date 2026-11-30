export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string compare (length leak only). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** APP_KEYS is a secret JSON map app_id -> sha256 hex of that app's key. A missing/broken map rejects everyone. */
export async function authenticateApp(appKeys: string | undefined, appId: string | null, key: string | null): Promise<boolean> {
  if (!appId || !key || !appKeys) return false;
  let map: Record<string, unknown>;
  try { map = JSON.parse(appKeys); } catch { return false; }
  const expected = Object.prototype.hasOwnProperty.call(map, appId) ? map[appId] : undefined;
  if (typeof expected !== "string") return false;
  return safeEqual(await sha256Hex(key), expected.toLowerCase());
}

export function authenticateReader(readToken: string | undefined, header: string | null): boolean {
  if (!readToken || readToken.length < 24 || !header) return false;
  const m = /^Bearer (.+)$/.exec(header);
  return !!m && safeEqual(m[1]!, readToken);
}
