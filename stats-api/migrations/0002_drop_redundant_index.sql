-- The primary key starts with (day, ...), so it already serves day-range reads. The extra index
-- only cost one more D1 row write on every new counter row.
DROP INDEX IF EXISTS idx_counts_day;
