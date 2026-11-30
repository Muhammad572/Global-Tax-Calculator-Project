import { EVENTS, LIMITS, PLATFORMS } from "./config";

export interface CountedEvent { event: string; tag: string; count: number; value: number }
export interface Batch { platform: string; version: string; events: CountedEvent[] }
export type Parsed = { ok: true; batch: Batch } | { ok: false; status: 400 | 413; error: string };

const VERSION = /^[0-9A-Za-z._-]{1,20}$/;
const TAG = /^[a-z0-9_]{1,24}$/;
const bad = (error: string): Parsed => ({ ok: false, status: 400, error });
const isInt = (x: unknown, lo: number, hi: number): x is number =>
  typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;

/** Body shape: {"platform":"android","version":"1.2.0","events":[{"e":"win","n":1,"v":42,"t":"hard"}]} */
export function parseBatch(text: string): Parsed {
  if (new TextEncoder().encode(text).length > LIMITS.maxBodyBytes) return { ok: false, status: 413, error: "too large" };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return bad("invalid json"); }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad("invalid body");
  const o = raw as Record<string, unknown>;
  if (typeof o.platform !== "string" || !(PLATFORMS as readonly string[]).includes(o.platform)) return bad("invalid platform");
  if (typeof o.version !== "string" || !VERSION.test(o.version)) return bad("invalid version");
  if (!Array.isArray(o.events) || o.events.length < 1 || o.events.length > LIMITS.maxEvents) return bad("invalid events");
  const events: CountedEvent[] = [];
  for (const item of o.events) {
    if (typeof item !== "object" || item === null) return bad("invalid event");
    const e = item as Record<string, unknown>;
    if (typeof e.e !== "string" || !(EVENTS as readonly string[]).includes(e.e)) return bad("unknown event");
    const count = e.n === undefined ? 1 : e.n;
    const value = e.v === undefined ? 0 : e.v;
    const tag = e.t === undefined ? "" : e.t;
    if (!isInt(count, 1, LIMITS.maxCount)) return bad("invalid count");
    if (!isInt(value, 0, LIMITS.maxValue)) return bad("invalid value");
    if (typeof tag !== "string" || (tag !== "" && !TAG.test(tag))) return bad("invalid tag");
    events.push({ event: e.e, tag, count, value });
  }
  return { ok: true, batch: { platform: o.platform, version: o.version, events } };
}
