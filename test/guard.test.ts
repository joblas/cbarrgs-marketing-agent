import { describe, expect, it } from "vitest";
import { guardText, SAFE_FALLBACK } from "../src/telegram/guard";

const o = { lang: "en" as const, instagramLane: true };

describe("output guard", () => {
  it("keeps three lines and truncates the rest", () => {
    expect(guardText("a\nb\nc\nd\ne", o)).toBe("a\nb\nc");
  });
  it("allows a larger limit for site replies", () => {
    expect(
      guardText("1\n2\n3\n4\n5\n6\n7", { ...o, maxLines: 6 }).split("\n")
    ).toHaveLength(6);
  });
  it("strips markdown", () => {
    expect(guardText("**Hi** `there` [link](http://x.y)", o)).toBe(
      "Hi there link"
    );
  });
  it.each([
    "metrics",
    "funnel",
    "engagement",
    "KPI",
    "pitch window",
    "algorithm"
  ])("rejects banned word %s", (w) => {
    expect(guardText(`Look at your ${w} today`, o)).toBe(SAFE_FALLBACK.en);
  });
  it.each(["post for you", "schedule", "connect your Instagram"])(
    "rejects banned phrase %s",
    (w) => {
      expect(guardText(`I can ${w} now`, o)).toBe(SAFE_FALLBACK.en);
    }
  );
  it("rejects slash commands but allows paths inside words", () => {
    expect(guardText("Try /status now", o)).toBe(SAFE_FALLBACK.en);
    expect(guardText("Bio link cbarrgs.com/new and him/her", o)).toContain(
      "cbarrgs.com/new"
    );
  });
  it("uses the Spanish fallback", () => {
    expect(guardText("/log", { ...o, lang: "es" })).toBe(SAFE_FALLBACK.es);
  });
  it("blocks Instagram/Story/Reel wording when the lane is off", () => {
    const off = { lang: "en" as const, instagramLane: false };
    for (const t of [
      "Post it on Instagram",
      "Great Story",
      "Make a Reel",
      "two Stories"
    ])
      expect(guardText(t, off)).toBe(SAFE_FALLBACK.en);
    expect(
      guardText("Instagram: 2,538", { ...off, allowInstagramRead: true })
    ).toBe("Instagram: 2,538");
    expect(guardText("Great Story", o)).toBe("Great Story");
  });
  it("falls back on empty input", () => {
    expect(guardText("  \n ", o)).toBe(SAFE_FALLBACK.en);
  });
});

describe("Instagram write phrases with read-only allowance", () => {
  const ro = {
    lang: "en" as const,
    instagramLane: false,
    allowInstagramRead: true
  };
  it("keeps read-only follower wording", () => {
    expect(guardText("Instagram followers: 2,700 (↑12)", ro)).toContain(
      "2,700"
    );
  });
  it.each([
    "Post a Story with that photo",
    "Here is a caption for Instagram",
    "Make a Reel of the chorus",
    "Sube una historia con eso",
    "Instagram Story idea: the studio"
  ])("blocks %s", (t) => {
    expect(guardText(t, ro)).toBe(SAFE_FALLBACK.en);
  });
  it("lane on allows them", () => {
    expect(
      guardText("Post a Story with that photo", {
        lang: "en",
        instagramLane: true
      })
    ).toContain("Story");
  });
});
