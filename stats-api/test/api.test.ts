import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/auth";
import { handle, type Env } from "../src/index";
import { AUD, TEAM, goodClaims, makeKey, sign } from "./helpers";
import type { ReadOpts, StatRow, Store } from "../src/store";
import type { CountedEvent } from "../src/validate";

class MemStore implements Store {
  requests = new Map<string, number>();
  rows = new Map<string, { count: number; value: number; day: string; app: string; platform: string; version: string; event: string; tag: string }>();
  async bumpRequests(day: string, app: string) {
    const k = day + app; this.requests.set(k, (this.requests.get(k) ?? 0) + 1); return this.requests.get(k)!;
  }
  async rowCount(day: string, app: string) { return [...this.rows.values()].filter((r) => r.day === day && r.app === app).length; }
  async addEvents(day: string, app: string, platform: string, version: string, events: CountedEvent[]) {
    for (const e of events) {
      const k = [day, app, platform, version, e.event, e.tag].join("|");
      const r = this.rows.get(k) ?? { count: 0, value: 0, day, app, platform, version, event: e.event, tag: e.tag };
      r.count += e.count; r.value += e.value; this.rows.set(k, r);
    }
  }
  async readStats(since: string, opts: ReadOpts = {}): Promise<StatRow[]> {
    const out = new Map<string, StatRow>();
    for (const r of this.rows.values()) {
      if (r.day < since || (opts.app && r.app !== opts.app)) continue;
      const k = [opts.daily ? r.day : "", r.app, r.platform, r.version, r.event, r.tag].join("|");
      const x = out.get(k) ?? { ...(opts.daily ? { day: r.day } : {}), app_id: r.app, platform: r.platform, version: r.version, event: r.event, tag: r.tag, count: 0, value_sum: 0 };
      x.count += r.count; x.value_sum += r.value; out.set(k, x);
    }
    return [...out.values()];
  }
}

const NOW = new Date("2026-11-30T12:00:00Z");
const READ = "r".repeat(32);
let env: Env; let store: MemStore;

beforeEach(async () => {
  store = new MemStore();
  env = { DB: {} as D1Database, READ_TOKEN: READ, MAX_REQUESTS_PER_APP_PER_DAY: "3",
    APP_KEYS: JSON.stringify({ fruitshoot: await sha256Hex("key-fs"), other: await sha256Hex("key-other") }) };
});

const post = (body: unknown, headers: Record<string, string> = { "x-app-id": "fruitshoot", "x-app-key": "key-fs" }, raw?: string) =>
  handle(new Request("https://s/v1/events", { method: "POST", headers, body: raw ?? JSON.stringify(body) }), env, store, NOW);
const good = { platform: "android", version: "1.2.0", events: [{ e: "win", n: 2, t: "hard" }, { e: "game_over", v: 40 }] };

describe("events: auth", () => {
  it("accepts a valid key and stores counters", async () => {
    expect((await post(good)).status).toBe(204);
    const rows = await store.readStats("2026-11-30");
    expect(rows.find((r) => r.event === "win")?.count).toBe(2);
    expect(rows.find((r) => r.event === "game_over")?.value_sum).toBe(40);
  });
  it("rejects wrong key, missing headers, unknown app, and another app's key", async () => {
    expect((await post(good, { "x-app-id": "fruitshoot", "x-app-key": "nope" })).status).toBe(401);
    expect((await post(good, { "x-app-id": "fruitshoot" })).status).toBe(401);
    expect((await post(good, {})).status).toBe(401);
    expect((await post(good, { "x-app-id": "ghost", "x-app-key": "key-fs" })).status).toBe(401);
    expect((await post(good, { "x-app-id": "other", "x-app-key": "key-fs" })).status).toBe(401);
    expect((await post(good, { "x-app-id": "__proto__", "x-app-key": "x" })).status).toBe(401);
  });
  it("rejects everyone when APP_KEYS is missing or broken", async () => {
    env.APP_KEYS = undefined; expect((await post(good)).status).toBe(401);
    env.APP_KEYS = "not json"; expect((await post(good)).status).toBe(401);
  });
  it("unauthorized requests cost no database work", async () => {
    await post(good, { "x-app-id": "fruitshoot", "x-app-key": "nope" });
    expect(store.requests.size).toBe(0);
  });
  it("only POST is allowed", async () => {
    const r = await handle(new Request("https://s/v1/events"), env, store, NOW);
    expect(r.status).toBe(405);
  });
});

describe("events: validation", () => {
  const cases: [string, unknown][] = [
    ["unknown event", { ...good, events: [{ e: "hack" }] }],
    ["bad platform", { ...good, platform: "windows" }],
    ["bad version", { ...good, version: "1.2 0" }],
    ["no events", { ...good, events: [] }],
    ["too many events", { ...good, events: Array(41).fill({ e: "win" }) }],
    ["count zero", { ...good, events: [{ e: "win", n: 0 }] }],
    ["count too large", { ...good, events: [{ e: "win", n: 1001 }] }],
    ["fractional count", { ...good, events: [{ e: "win", n: 1.5 }] }],
    ["negative value", { ...good, events: [{ e: "win", v: -1 }] }],
    ["bad tag", { ...good, events: [{ e: "win", t: "Hard Mode!" }] }],
    ["array body", [1, 2]],
  ];
  for (const [name, body] of cases) it(`rejects ${name}`, async () => expect((await post(body)).status).toBe(400));
  it("rejects invalid JSON", async () => expect((await post(null, undefined, "{nope")).status).toBe(400));
  it("rejects an oversized body", async () => {
    const big = { ...good, events: Array(40).fill({ e: "win", t: "x".repeat(24) }), pad: "y".repeat(5000) };
    expect((await post(big)).status).toBe(413);
  });
  it("stores nothing when any event is invalid", async () => {
    await post({ ...good, events: [{ e: "win" }, { e: "hack" }] });
    expect(store.rows.size).toBe(0);
  });
});

describe("events: crash side", () => {
  it("accepts crash_last_session and app_error with a code tag", async () => {
    const r = await post({ ...good, events: [{ e: "crash_last_session" }, { e: "app_error", t: "ads_null_ref", n: 3 }] });
    expect(r.status).toBe(204);
    expect((await store.readStats("2026-11-30")).find((x) => x.event === "app_error")?.count).toBe(3);
  });
});

describe("events: limits", () => {
  it("stops after the daily request cap and resumes the next day", async () => {
    for (let i = 0; i < 3; i++) expect((await post(good)).status).toBe(204);
    expect((await post(good)).status).toBe(429);
    const tomorrow = new Date("2026-12-01T00:00:01Z");
    const r = await handle(new Request("https://s/v1/events", { method: "POST",
      headers: { "x-app-id": "fruitshoot", "x-app-key": "key-fs" }, body: JSON.stringify(good) }), env, store, tomorrow);
    expect(r.status).toBe(204);
  });
  it("caps the number of distinct counter rows per app per day", async () => {
    env.MAX_REQUESTS_PER_APP_PER_DAY = "100000";
    for (let b = 0; b < 25; b++) {
      const events = Array.from({ length: 40 }, (_, i) => ({ e: "win", t: `t${b}_${i}` }));
      await post({ ...good, events });
    }
    expect(await store.rowCount("2026-11-30", "fruitshoot")).toBeLessThanOrEqual(1000);
    expect((await post({ ...good, events: [{ e: "win", t: "fresh" }] })).status).toBe(429);
  });
  it("one app's cap does not block another", async () => {
    for (let i = 0; i < 4; i++) await post(good);
    expect((await post(good, { "x-app-id": "other", "x-app-key": "key-other" })).status).toBe(204);
  });
});

describe("stats (read)", () => {
  const get = (path: string, auth?: string) =>
    handle(new Request("https://s" + path, { headers: auth ? { authorization: auth } : {} }), env, store, NOW);
  it("needs the read token; an app key does not work", async () => {
    expect((await get("/v1/stats")).status).toBe(401);
    expect((await get("/v1/stats", "Bearer wrong")).status).toBe(401);
    expect((await get("/v1/stats", "Bearer key-fs")).status).toBe(401);
  });
  it("is closed when READ_TOKEN is unset or too short", async () => {
    env.READ_TOKEN = undefined; expect((await get("/v1/stats", "Bearer undefined")).status).toBe(401);
    env.READ_TOKEN = "short"; expect((await get("/v1/stats", "Bearer short")).status).toBe(401);
  });
  it("returns rows for the window and filters by app", async () => {
    await post(good);
    await post(good, { "x-app-id": "other", "x-app-key": "key-other" });
    const all = await (await get("/v1/stats?days=7", `Bearer ${READ}`)).json() as { rows: StatRow[] };
    expect(new Set(all.rows.map((r) => r.app_id))).toEqual(new Set(["fruitshoot", "other"]));
    const one = await (await get("/v1/stats?app=other", `Bearer ${READ}`)).json() as { rows: StatRow[] };
    expect(one.rows.every((r) => r.app_id === "other")).toBe(true);
    expect((await get("/v1/stats?app=Bad%20App", `Bearer ${READ}`)).status).toBe(400);
  });
  it("never stores or returns ip/device fields", async () => {
    await post(good);
    const text = JSON.stringify([...store.rows.values()]);
    expect(text).not.toMatch(/ip|device|adid/i);
  });
});

describe("stats: tags, versions and daily split", () => {
  const get = (path: string) => handle(new Request("https://s" + path, { headers: { authorization: `Bearer ${READ}` } }), env, store, NOW);
  it("returns tag and version, aggregated over days by default", async () => {
    await post(good);
    await handle(new Request("https://s/v1/events", { method: "POST", headers: { "x-app-id": "fruitshoot", "x-app-key": "key-fs" }, body: JSON.stringify(good) }), env, store, new Date("2026-11-29T10:00:00Z"));
    const r = (await (await get("/v1/stats?days=7")).json() as { rows: StatRow[] }).rows;
    const win = r.find((x) => x.event === "win" && x.tag === "hard")!;
    expect(win.version).toBe("1.2.0"); expect(win.count).toBe(4); expect(win.day).toBeUndefined();
    const d = (await (await get("/v1/stats?days=7&daily=1")).json() as { rows: StatRow[] }).rows.filter((x) => x.event === "win");
    expect(d.map((x) => x.day).sort()).toEqual(["2026-11-29", "2026-11-30"]);
  });
});

describe("dashboard (Access-protected)", () => {
  let key: Awaited<ReturnType<typeof makeKey>>;
  const SEC = Math.floor(NOW.getTime() / 1000);
  const deps = () => ({ getKeys: async () => [key.jwk] });
  const call = (path: string, token?: string, e: Env = env) =>
    handle(new Request("https://s" + path, { headers: token ? { "cf-access-jwt-assertion": token } : {} }), e, store, NOW, deps());
  beforeEach(async () => { key = await makeKey("k1"); env.ACCESS_TEAM_DOMAIN = TEAM; env.ACCESS_AUD = AUD; });

  it("does not exist (404) until Access is configured", async () => {
    delete env.ACCESS_TEAM_DOMAIN;
    expect((await call("/dashboard", await sign(key, goodClaims(SEC)))).status).toBe(404);
    expect((await call("/dashboard/data", await sign(key, goodClaims(SEC)))).status).toBe(404);
  });
  it("refuses a request without a valid Access token (403)", async () => {
    expect((await call("/dashboard")).status).toBe(403);
    expect((await call("/dashboard/data")).status).toBe(403);
    expect((await call("/dashboard", "garbage")).status).toBe(403);
    const forged = await makeKey("k1");
    expect((await call("/dashboard/data", await sign(forged, goodClaims(SEC)))).status).toBe(403);
    expect((await call("/dashboard", await sign(key, goodClaims(SEC, { aud: ["b".repeat(64)] })))).status).toBe(403);
  });
  it("the read token and app keys do NOT open the dashboard", async () => {
    const r = await handle(new Request("https://s/dashboard/data", { headers: { authorization: `Bearer ${READ}`, "x-app-id": "fruitshoot", "x-app-key": "key-fs" } }), env, store, NOW, deps());
    expect(r.status).toBe(403);
  });
  it("serves the page with a strict CSP and a fresh nonce each time", async () => {
    const t = await sign(key, goodClaims(SEC));
    const a = await call("/dashboard", t), b = await call("/dashboard", t);
    expect(a.status).toBe(200);
    const csp = a.headers.get("content-security-policy")!;
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)![1]!;
    const html = await a.text();
    expect(html).toContain(`<script nonce="${nonce}">`); expect(html).toContain(`<style nonce="${nonce}">`);
    expect(html).not.toContain("__NONCE__");
    expect(csp).toContain("default-src 'none'"); expect(csp).toContain("connect-src 'self'"); expect(csp).not.toContain("unsafe-inline");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(a.headers.get("x-robots-tag")).toContain("noindex"); expect(a.headers.get("cache-control")).toBe("no-store");
    expect(/script-src 'nonce-([^']+)'/.exec(b.headers.get("content-security-policy")!)![1]).not.toBe(nonce);
  });
  it("the page has no external resources and never uses innerHTML", async () => {
    const html = await (await call("/dashboard", await sign(key, goodClaims(SEC)))).text();
    expect(html).not.toMatch(/innerHTML|outerHTML|document\.write|insertAdjacentHTML|eval\(/);
    expect(html).not.toMatch(/(src|href)=["']https?:/);
    expect(html).not.toMatch(/\$\{/);
  });
  it("returns data to a valid token, with daily and app options", async () => {
    await post(good);
    const t = await sign(key, goodClaims(SEC));
    const all = await (await call("/dashboard/data?days=7", t)).json() as { rows: StatRow[] };
    expect(all.rows.some((x) => x.app_id === "fruitshoot" && x.event === "win")).toBe(true);
    const one = await (await call("/dashboard/data?days=7&app=fruitshoot&daily=1", t)).json() as { rows: StatRow[] };
    expect(one.rows.every((x) => x.app_id === "fruitshoot" && x.day === "2026-11-30")).toBe(true);
    expect((await call("/dashboard/data?app=Bad%20App", t)).status).toBe(400);
  });
  it("only GET is allowed", async () => {
    const r = await handle(new Request("https://s/dashboard", { method: "POST", headers: { "cf-access-jwt-assertion": await sign(key, goodClaims(SEC)) } }), env, store, NOW, deps());
    expect(r.status).toBe(405);
  });
});

describe("misc", () => {
  it("health works and unknown paths 404", async () => {
    expect((await handle(new Request("https://s/health"), env, store, NOW)).status).toBe(200);
    expect((await handle(new Request("https://s/other"), env, store, NOW)).status).toBe(404);
  });
});
