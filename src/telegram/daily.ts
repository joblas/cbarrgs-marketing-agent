import { addDaysKey } from "./time";

export type ReleaseLite = {
  id: number;
  title: string;
  release_date: string;
  day7_plays: number | null;
  day28_plays: number | null;
};

export type DueCheck = { id: number; which: 7 | 28; title: string };

/** Day-7 / day-28 play check due on `dateKey` (up to 3 days late, asked once). */
export function findDueCheck(
  releases: ReleaseLite[],
  asked: Set<string>,
  dateKey: string
): DueCheck | null {
  for (const r of releases) {
    for (const which of [7, 28] as const) {
      const got = which === 7 ? r.day7_plays : r.day28_plays;
      if (got !== null) continue;
      if (asked.has(`${r.id}:${which}`)) continue;
      const due = addDaysKey(r.release_date, which);
      if (dateKey >= due && dateKey <= addDaysKey(due, 3))
        return { id: r.id, which, title: r.title };
    }
  }
  return null;
}

export type DailyChoice =
  | { kind: "check"; check: DueCheck }
  | { kind: "setup"; step: 0 | 1 }
  | { kind: "idea" }
  | { kind: "wed" }
  | { kind: "fri" }
  | { kind: "thumbs" }
  | { kind: "tiny"; idx: number };

export type DailyInput = {
  dateKey: string;
  weekday: number; // 0 = Sunday (LA)
  postsThisWeek: number;
  check: DueCheck | null;
  setupStep: number;
  introDate: string | null;
  dayOfYear: number;
};

/** One message per day. A due play-check replaces everything else. */
export function pickDaily(i: DailyInput): DailyChoice {
  if (i.check) return { kind: "check", check: i.check };
  if (i.introDate && i.dateKey > i.introDate && i.setupStep < 2)
    return { kind: "setup", step: i.setupStep as 0 | 1 };
  if (i.weekday === 1) return { kind: "idea" };
  if (i.weekday === 3) return { kind: "wed" };
  if (i.weekday === 5) return { kind: "fri" };
  if (i.postsThisWeek >= 3) return { kind: "thumbs" };
  return { kind: "tiny", idx: i.dayOfYear };
}
