import { authenticateApp, authenticateReader } from "./auth";
import { LIMITS } from "./config";
import { D1Store, type Store } from "./store";
import { parseBatch } from "./validate";

export interface Env {
  DB: D1Database;
  APP_KEYS?: string;
  READ_TOKEN?: string;
  MAX_REQUESTS_PER_APP_PER_DAY?: string;
}

const APP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status: number, error: string) => json(status, { error });
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export async function handle(req: Request, env: Env, store: Store, now: Date = new Date()): Promise<Response> {
  const url = new URL(req.url);

  if (url.pathname === "/health") return req.method === "GET" ? json(200, { ok: true }) : fail(405, "method not allowed");

  if (url.pathname === "/v1/events") {
    if (req.method !== "POST") return fail(405, "method not allowed");
    const appId = req.headers.get("x-app-id");
    if (!appId || !APP_ID.test(appId) || !(await authenticateApp(env.APP_KEYS, appId, req.headers.get("x-app-key")))) {
      return fail(401, "unauthorized");
    }
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > LIMITS.maxBodyBytes) return fail(413, "too large");
    const parsed = parseBatch(await req.text());
    if (!parsed.ok) return fail(parsed.status, parsed.error);

    const day = dayOf(now);
    const cap = Number(env.MAX_REQUESTS_PER_APP_PER_DAY) || LIMITS.defaultRequestsPerAppPerDay;
    if ((await store.bumpRequests(day, appId)) > cap) return fail(429, "daily limit reached");
    if ((await store.rowCount(day, appId)) >= LIMITS.maxRowsPerAppPerDay) return fail(429, "daily limit reached");

    await store.addEvents(day, appId, parsed.batch.platform, parsed.batch.version, parsed.batch.events);
    return new Response(null, { status: 204 });
  }

  if (url.pathname === "/v1/stats") {
    if (req.method !== "GET") return fail(405, "method not allowed");
    if (!authenticateReader(env.READ_TOKEN, req.headers.get("authorization"))) return fail(401, "unauthorized");
    const days = Math.min(Math.max(Math.trunc(Number(url.searchParams.get("days") ?? "7")) || 7, 1), 366);
    const since = dayOf(new Date(now.getTime() - (days - 1) * 86_400_000));
    const app = url.searchParams.get("app") ?? undefined;
    if (app !== undefined && !APP_ID.test(app)) return fail(400, "invalid app");
    return json(200, { since, rows: await store.readStats(since, app) });
  }

  return fail(404, "not found");
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env, new D1Store(env.DB)),
} satisfies ExportedHandler<Env>;
