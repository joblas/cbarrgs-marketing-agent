import { describe, expect, it } from "vitest";
import {
  dailyDue,
  isQuietHours,
  laParts,
  laWallToUtc,
  nextDailyInstant,
  nextWake
} from "../src/telegram/time";

const base = { intro_sent: 1, mute_until: 0, last_daily_sent: null };

describe("Los Angeles time", () => {
  it("11:00 LA is 19:00Z in winter and 18:00Z in summer (DST)", () => {
    expect(new Date(laWallToUtc(2026, 12, 14, 11)).toISOString()).toBe(
      "2026-12-14T19:00:00.000Z"
    );
    expect(new Date(laWallToUtc(2026, 7, 14, 11)).toISOString()).toBe(
      "2026-07-14T18:00:00.000Z"
    );
  });
  it("next 11:00 crosses the spring-forward day correctly", () => {
    // Sat 2026-03-07 12:00 PST -> next 11:00 is Sun 03-08 11:00 PDT = 18:00Z
    const t = Date.UTC(2026, 2, 7, 20, 0);
    expect(new Date(nextDailyInstant(t)).toISOString()).toBe(
      "2026-03-08T18:00:00.000Z"
    );
    expect(laParts(nextDailyInstant(t)).h).toBe(11);
  });
  it("next 11:00 crosses the fall-back day correctly", () => {
    // Sat 2026-10-31 12:00 PDT -> Sun 11-01 11:00 PST = 19:00Z
    const t = Date.UTC(2026, 9, 31, 19, 0);
    expect(new Date(nextDailyInstant(t)).toISOString()).toBe(
      "2026-11-01T19:00:00.000Z"
    );
  });
  it("alarm wakes at least every 15 minutes and never overshoots 11:00", () => {
    const t = Date.UTC(2026, 11, 14, 10, 0);
    expect(nextWake(t)).toBe(t + 15 * 60_000);
    const near = laWallToUtc(2026, 12, 14, 10, 55);
    expect(nextWake(near)).toBe(laWallToUtc(2026, 12, 14, 11));
  });
  it("quiet hours are 21:00-09:00 LA", () => {
    const at = (h: number) => laWallToUtc(2026, 12, 14, h);
    expect(isQuietHours(at(20))).toBe(false);
    expect(isQuietHours(at(21))).toBe(true);
    expect(isQuietHours(at(3))).toBe(true);
    expect(isQuietHours(at(9))).toBe(false);
    // summer too
    expect(isQuietHours(laWallToUtc(2026, 7, 14, 22))).toBe(true);
  });
  it("daily is due from 11:00, once per LA date", () => {
    const at = (h: number, m = 0) => laWallToUtc(2026, 12, 14, h, m);
    expect(dailyDue(at(10, 59), base)).toBe(false);
    expect(dailyDue(at(11), base)).toBe(true);
    expect(dailyDue(at(11), { ...base, last_daily_sent: "2026-12-14" })).toBe(
      false
    );
    expect(dailyDue(at(21), base)).toBe(false);
    expect(dailyDue(at(11), { ...base, intro_sent: 0 })).toBe(false);
  });
  it("daily is due at 11:00 LA on both sides of DST changes", () => {
    expect(dailyDue(Date.UTC(2026, 2, 8, 18, 0), base)).toBe(true); // PDT
    expect(dailyDue(Date.UTC(2026, 2, 8, 17, 59), base)).toBe(false);
    expect(dailyDue(Date.UTC(2026, 10, 1, 19, 0), base)).toBe(true); // PST
    expect(dailyDue(Date.UTC(2026, 10, 1, 18, 0), base)).toBe(false);
  });
  it("Not today mutes for 24 hours then resumes", () => {
    const tap = laWallToUtc(2026, 12, 14, 11, 5);
    const muted = {
      ...base,
      mute_until: tap + 24 * 3600_000,
      last_daily_sent: "2026-12-14"
    };
    expect(dailyDue(laWallToUtc(2026, 12, 15, 11), muted)).toBe(false);
    expect(dailyDue(laWallToUtc(2026, 12, 15, 11, 10), muted)).toBe(true);
  });
});
