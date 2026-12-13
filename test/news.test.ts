import { describe, expect, it } from "vitest";
import { NEWS_VERSION, pickNews } from "../src/news";

describe("/api/news shape is unchanged", () => {
  it("serves exactly {headline, subheadline, ctaText}", () => {
    expect(Object.keys(pickNews(undefined)).sort()).toEqual([
      "ctaText",
      "headline",
      "subheadline"
    ]);
    expect(pickNews(undefined)).toEqual({
      headline: "",
      subheadline: "",
      ctaText: ""
    });
  });
  it("a stored row at the current version wins and drops the version field", () => {
    const row = {
      headline: "h",
      subheadline: "s",
      ctaText: "c",
      version: NEWS_VERSION
    };
    expect(pickNews(row)).toEqual({
      headline: "h",
      subheadline: "s",
      ctaText: "c"
    });
  });
  it("older rows are ignored", () => {
    expect(
      pickNews({
        headline: "h",
        subheadline: "s",
        ctaText: "c",
        version: NEWS_VERSION - 1
      })
    ).toEqual({
      headline: "",
      subheadline: "",
      ctaText: ""
    });
  });
});
