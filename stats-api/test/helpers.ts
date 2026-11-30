// Builds real RS256 Access-style tokens so the verifier is tested against genuine signatures.
export const TEAM = "factory.cloudflareaccess.com";
export const AUD = "a".repeat(64);

const b64u = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uJson = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));

export async function makeKey(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as { n: string; e: string };
  return { kid, privateKey: pair.privateKey, jwk: { kid, kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256" } };
}

export async function sign(key: Awaited<ReturnType<typeof makeKey>>, claims: Record<string, unknown>, header: Record<string, unknown> = {}) {
  const h = b64uJson({ alg: "RS256", kid: key.kid, typ: "JWT", ...header });
  const p = b64uJson(claims);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

export const goodClaims = (nowSec: number, over: Record<string, unknown> = {}) =>
  ({ iss: `https://${TEAM}`, aud: [AUD], exp: nowSec + 3600, iat: nowSec - 10, email: "owner@example.com", ...over });
