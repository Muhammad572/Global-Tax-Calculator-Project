// The only things an app may send. Change here (and in the apps) to add an event.
export const EVENTS = [
  "app_open", "tutorial_done", "mode_started", "game_over", "win",
  "rewarded_shown", "rewarded_completed", "shop_buy", "daily_gift", "quit",
  // crash side: the app reports on the NEXT launch that the last session ended abnormally,
  // and caught exceptions are counted by a short code (tag), never a stack trace or user data.
  "crash_last_session", "app_error",
] as const;
export type EventName = (typeof EVENTS)[number];

export const PLATFORMS = ["android", "ios", "roku", "tvos", "web"] as const;

export const LIMITS = {
  maxBodyBytes: 4096,
  maxEvents: 40,
  maxCount: 1000,
  maxValue: 1_000_000,
  maxRowsPerAppPerDay: 1000, // distinct counter rows; stops tag flooding
  defaultRequestsPerAppPerDay: 3000,
} as const;
