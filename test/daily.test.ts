import { describe, expect, it } from "vitest";
import {
  findDueCheck,
  pickDaily,
  type DailyInput
} from "../src/telegram/daily";

const base: DailyInput = {
  dateKey: "2026-12-15",
  weekday: 2,
  postsThisWeek: 0,
  check: null,
  setupStep: 2,
  introDate: "2026-12-10",
  dayOfYear: 7
};

describe("daily rotation", () => {
  it("Mon idea, Wed posted?, Fri numbers", () => {
    expect(pickDaily({ ...base, weekday: 1 }).kind).toBe("idea");
    expect(pickDaily({ ...base, weekday: 3 }).kind).toBe("wed");
    expect(pickDaily({ ...base, weekday: 5 }).kind).toBe("fri");
  });
  it("other days: tiny prompt, or a thumbs up with 3+ posts", () => {
    expect(pickDaily({ ...base, weekday: 2 }).kind).toBe("tiny");
    expect(pickDaily({ ...base, weekday: 4, postsThisWeek: 3 }).kind).toBe(
      "thumbs"
    );
    expect(pickDaily({ ...base, weekday: 4, postsThisWeek: 2 }).kind).toBe(
      "tiny"
    );
    // 3 posts does not suppress Monday/Wednesday/Friday content
    expect(pickDaily({ ...base, weekday: 1, postsThisWeek: 5 }).kind).toBe(
      "idea"
    );
  });
  it("day-7 / day-28 check REPLACES the weekday message", () => {
    const check = { id: 2, which: 7 as const, title: "" };
    for (const weekday of [1, 3, 5, 2])
      expect(pickDaily({ ...base, weekday, check }).kind).toBe("check");
  });
  it("setup questions take the first two days after the intro, one per day", () => {
    expect(
      pickDaily({ ...base, setupStep: 0, introDate: "2026-12-14" })
    ).toEqual({
      kind: "setup",
      step: 0
    });
    expect(
      pickDaily({ ...base, setupStep: 1, introDate: "2026-12-14" })
    ).toEqual({
      kind: "setup",
      step: 1
    });
    // not on the intro day itself
    expect(
      pickDaily({ ...base, setupStep: 0, introDate: "2026-12-15" }).kind
    ).not.toBe("setup");
  });
  it("finds the day-7 and day-28 checks once", () => {
    const rel = [
      {
        id: 1,
        title: "A",
        release_date: "2026-10-23",
        day7_plays: null,
        day28_plays: null
      },
      {
        id: 2,
        title: "",
        release_date: "2026-12-11",
        day7_plays: null,
        day28_plays: null
      }
    ];
    expect(findDueCheck(rel, new Set(), "2026-12-17")).toBeNull();
    expect(findDueCheck(rel, new Set(), "2026-12-18")).toEqual({
      id: 2,
      which: 7,
      title: ""
    });
    expect(findDueCheck(rel, new Set(["2:7"]), "2026-12-18")).toBeNull();
    expect(findDueCheck(rel, new Set(["2:7"]), "2027-01-08")).toEqual({
      id: 2,
      which: 28,
      title: ""
    });
    expect(findDueCheck(rel, new Set(), "2027-01-20")).toBeNull();
  });
});
