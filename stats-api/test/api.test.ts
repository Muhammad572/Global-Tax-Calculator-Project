import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/auth";
import { handle, type Env } from "../src/index";
import type { StatRow, Store } from "../src/store";
import type { CountedEvent } from "../src/validate";

class MemStore implements Store {
  requests = new Map<string, number>();
  rows = new Map<string, { count: number; value: number; day: string; app: string; platform: string; event: string }>();
  async bumpRequests(day: string, app: string) {
    const k = day + app; this.requests.set(k, (this.requests.get(k) ?? 0) + 1); return this.requests.get(k)!;
  }
  async rowCount(day: string, app: string) { return [...this.rows.values()].filter((r) => r.day === day && r.app === app).length; }
  async addEvents(day: string, app: string, platform: string, version: string, events: CountedEvent[]) {
    for (const e of events) {
      const k = [day, app, platform, version, e.event, e.tag].join("|");
      const r = this.rows.get(k) ?? { count: 0, value: 0, day, app, platform, event: e.event };
      r.count += e.count; r.value += e.value; this.rows.set(k, r);
    }
  }
  async readStats(since: string, app?: string): Promise<StatRow[]> {
    return [...this.rows.values()].filter((r) => r.day >= since && (!app || r.app === app))
      .map((r) => ({ day: r.day, app_id: r.app, platform: r.platform, event: r.event, count: r.count, value_sum: r.value }));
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

describe("misc", () => {
  it("health works and unknown paths 404", async () => {
    expect((await handle(new Request("https://s/health"), env, store, NOW)).status).toBe(200);
    expect((await handle(new Request("https://s/other"), env, store, NOW)).status).toBe(404);
  });
});
