-- Daily counters only. No IP, no device id, no advertising id, no per-user rows.
CREATE TABLE daily_counts (
  day       TEXT    NOT NULL,   -- UTC date, YYYY-MM-DD
  app_id    TEXT    NOT NULL,
  platform  TEXT    NOT NULL,
  version   TEXT    NOT NULL,
  event     TEXT    NOT NULL,
  tag       TEXT    NOT NULL DEFAULT '',
  count     INTEGER NOT NULL DEFAULT 0,
  value_sum INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, app_id, platform, version, event, tag)
);
CREATE INDEX idx_counts_day ON daily_counts (day);

-- Per-app request counter used for the daily request cap.
CREATE TABLE app_day (
  day      TEXT    NOT NULL,
  app_id   TEXT    NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, app_id)
);
