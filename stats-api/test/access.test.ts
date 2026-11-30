import { beforeAll, describe, expect, it } from "vitest";
import { accessConfig, verifyAccessJwt, type JwksFetcher } from "../src/access";
import { AUD, TEAM, goodClaims, makeKey, sign } from "./helpers";

const NOW = 1_800_000_000;
const cfg = { team: TEAM, aud: AUD };
let key: Awaited<ReturnType<typeof makeKey>>, other: Awaited<ReturnType<typeof makeKey>>;
let keysCalls: boolean[] = [];
const getKeys = (): JwksFetcher => async (_t, force) => { keysCalls.push(force); return [key.jwk]; };

beforeAll(async () => { key = await makeKey("k1"); other = await makeKey("k1"); });

describe("verifyAccessJwt", () => {
  it("accepts a valid token", async () => {
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW)), cfg, getKeys(), NOW)).toBe(true);
  });
  it("accepts aud given as a plain string", async () => {
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW, { aud: AUD })), cfg, getKeys(), NOW)).toBe(true);
  });
  it("rejects missing, malformed and empty tokens", async () => {
    for (const t of [null, "", "abc", "a.b", "a.b.c.d"]) expect(await verifyAccessJwt(t, cfg, getKeys(), NOW)).toBe(false);
  });
  it("rejects a token signed by a different key even with the same kid", async () => {
    expect(await verifyAccessJwt(await sign(other, goodClaims(NOW)), cfg, getKeys(), NOW)).toBe(false);
  });
  it("rejects a tampered payload", async () => {
    const t = await sign(key, goodClaims(NOW));
    const [h, p, s] = t.split(".");
    const forged = btoa(JSON.stringify({ ...goodClaims(NOW), email: "evil@example.com" })).replace(/=+$/, "");
    expect(await verifyAccessJwt(`${h}.${forged}.${s}`, cfg, getKeys(), NOW)).toBe(false);
    expect(p).not.toBe(forged);
  });
  it("rejects wrong audience, wrong issuer, expired and not-yet-valid tokens", async () => {
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW, { aud: ["b".repeat(64)] })), cfg, getKeys(), NOW)).toBe(false);
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW, { iss: "https://evil.cloudflareaccess.com" })), cfg, getKeys(), NOW)).toBe(false);
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW, { exp: NOW - 1 })), cfg, getKeys(), NOW)).toBe(false);
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW, { exp: undefined })), cfg, getKeys(), NOW)).toBe(false);
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW, { nbf: NOW + 3600 })), cfg, getKeys(), NOW)).toBe(false);
  });
  it("rejects alg none and HS256 downgrade attempts", async () => {
    for (const alg of ["none", "HS256"]) expect(await verifyAccessJwt(await sign(key, goodClaims(NOW), { alg }), cfg, getKeys(), NOW)).toBe(false);
  });
  it("rejects an unknown kid after one forced refresh", async () => {
    keysCalls = [];
    const t = await sign(key, goodClaims(NOW), { kid: "unknown" });
    expect(await verifyAccessJwt(t, cfg, getKeys(), NOW)).toBe(false);
    expect(keysCalls).toEqual([false, true]);
  });
  it("is false (not an exception) when the key fetch fails", async () => {
    const boom: JwksFetcher = async () => { throw new Error("network"); };
    expect(await verifyAccessJwt(await sign(key, goodClaims(NOW)), cfg, boom, NOW)).toBe(false);
  });
});

describe("accessConfig", () => {
  it("needs a well-formed team domain and audience", () => {
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD })).toEqual({ team: TEAM, aud: AUD });
    expect(accessConfig({})).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM })).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: "evil.com", ACCESS_AUD: AUD })).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: "x.cloudflareaccess.com/../y", ACCESS_AUD: AUD })).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "short" })).toBeNull();
  });
});
