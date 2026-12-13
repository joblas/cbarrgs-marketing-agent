import {
  DAILY_HOUR,
  QUIET_END_HOUR,
  QUIET_START_HOUR,
  TICK_MS,
  TIME_ZONE
} from "./config";

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short"
});

const WD: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

export type LaParts = {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  s: number;
  weekday: number; // 0 = Sunday
  dateKey: string; // YYYY-MM-DD in Los Angeles
};

export function laParts(ms: number): LaParts {
  const o: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  const y = Number(o.year);
  const m = Number(o.month);
  const d = Number(o.day);
  return {
    y,
    m,
    d,
    h: Number(o.hour) % 24,
    min: Number(o.minute),
    s: Number(o.second),
    weekday: WD[o.weekday] ?? 0,
    dateKey: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
  };
}

/** Offset of LA from UTC at instant `ms` (negative), in ms. DST-aware. */
export function laOffsetMs(ms: number): number {
  const p = laParts(ms);
  return (
    Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000
  );
}

/** UTC instant for an LA wall-clock time. Day may overflow (normalized). */
export function laWallToUtc(
  y: number,
  m: number,
  d: number,
  h: number,
  min = 0
): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = guess - laOffsetMs(guess);
  return guess - laOffsetMs(first);
}

export function isQuietHours(ms: number): boolean {
  const h = laParts(ms).h;
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
}

export type ChatTimes = {
  intro_sent: number;
  mute_until: number;
  last_daily_sent: string | null;
};

/** True when the one daily message may go out right now (idempotent per LA date). */
export function dailyDue(ms: number, c: ChatTimes): boolean {
  if (!c.intro_sent) return false;
  if (isQuietHours(ms)) return false;
  if (ms < c.mute_until) return false;
  const p = laParts(ms);
  if (p.h < DAILY_HOUR) return false;
  return c.last_daily_sent !== p.dateKey;
}

/** Next 11:00 LA instant strictly after `ms`. */
export function nextDailyInstant(ms: number): number {
  const p = laParts(ms);
  const today = laWallToUtc(p.y, p.m, p.d, DAILY_HOUR);
  return today > ms ? today : laWallToUtc(p.y, p.m, p.d + 1, DAILY_HOUR);
}

/** Alarm time: at least every 15 minutes, never later than the next 11:00 LA. */
export function nextWake(ms: number): number {
  return Math.max(ms + 60_000, Math.min(ms + TICK_MS, nextDailyInstant(ms)));
}

export function addDaysKey(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** UTC instant of Monday 00:00 LA of the week containing `ms`. */
export function weekStartUtc(ms: number): number {
  const p = laParts(ms);
  const sinceMon = (p.weekday + 6) % 7;
  return laWallToUtc(p.y, p.m, p.d - sinceMon, 0);
}

/** Next date (YYYY-MM-DD, LA) falling on `weekday` (0=Sun), today counts. */
export function nextWeekdayKey(ms: number, weekday: number): string {
  const p = laParts(ms);
  const diff = (weekday - p.weekday + 7) % 7;
  return addDaysKey(p.dateKey, diff);
}
