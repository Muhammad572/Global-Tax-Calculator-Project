import type { CountedEvent } from "./validate";

export interface StatRow { day?: string; app_id: string; platform: string; version: string; event: string; tag: string; count: number; value_sum: number }
export interface ReadOpts { app?: string; daily?: boolean }

export interface Store {
  /** Adds one request for the app today and returns today's total. */
  bumpRequests(day: string, appId: string): Promise<number>;
  rowCount(day: string, appId: string): Promise<number>;
  addEvents(day: string, appId: string, platform: string, version: string, events: CountedEvent[]): Promise<void>;
  /** Totals for the window per app/platform/version/event/tag; with `daily` also split by day. At most 20000 rows. */
  readStats(sinceDay: string, opts?: ReadOpts): Promise<StatRow[]>;
}

export class D1Store implements Store {
  constructor(private db: D1Database) {}

  async bumpRequests(day: string, appId: string): Promise<number> {
    const row = await this.db
      .prepare("INSERT INTO app_day (day, app_id, requests) VALUES (?1, ?2, 1) ON CONFLICT(day, app_id) DO UPDATE SET requests = requests + 1 RETURNING requests")
      .bind(day, appId).first<{ requests: number }>();
    return row?.requests ?? 0;
  }

  async rowCount(day: string, appId: string): Promise<number> {
    const row = await this.db.prepare("SELECT COUNT(*) AS n FROM daily_counts WHERE day = ?1 AND app_id = ?2")
      .bind(day, appId).first<{ n: number }>();
    return row?.n ?? 0;
  }

  async addEvents(day: string, appId: string, platform: string, version: string, events: CountedEvent[]): Promise<void> {
    const stmt = this.db.prepare(
      "INSERT INTO daily_counts (day, app_id, platform, version, event, tag, count, value_sum) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) " +
      "ON CONFLICT(day, app_id, platform, version, event, tag) DO UPDATE SET count = count + excluded.count, value_sum = value_sum + excluded.value_sum");
    await this.db.batch(events.map((e) => stmt.bind(day, appId, platform, version, e.event, e.tag, e.count, e.value)));
  }

  async readStats(sinceDay: string, opts: ReadOpts = {}): Promise<StatRow[]> {
    const cols = opts.daily ? "day, " : "";
    const sql = "SELECT " + cols + "app_id, platform, version, event, tag, SUM(count) AS count, SUM(value_sum) AS value_sum FROM daily_counts WHERE day >= ?1" +
      (opts.app ? " AND app_id = ?2" : "") +
      " GROUP BY " + cols + "app_id, platform, version, event, tag ORDER BY " + cols + "app_id, event LIMIT 20000";
    const q = opts.app ? this.db.prepare(sql).bind(sinceDay, opts.app) : this.db.prepare(sql).bind(sinceDay);
    return (await q.all<StatRow>()).results;
  }
}
