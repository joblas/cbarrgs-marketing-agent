import { describe, expect, it } from "vitest";
import {
  findNumber,
  parseCount,
  parseInstagramFollowers,
  parseSpotifyListeners,
  parseYoutubeSubs
} from "../src/telegram/parse";

describe("public page parsers", () => {
  it("parses counts", () => {
    expect(parseCount("12,040")).toBe(12040);
    expect(parseCount("12.040")).toBe(12040);
    expect(parseCount("2.5K")).toBe(2500);
    expect(parseCount("1.2M")).toBe(1200000);
    expect(parseCount("abc")).toBeNull();
    expect(findNumber("tengo 6,100 reproducciones")).toBe(6100);
  });
  it("reads the Instagram public profile og:description fixture", () => {
    const html = `<html><head><meta property="og:description" content="2,610 Followers, 301 Following, 98 Posts - See Instagram photos and videos from Cbarrgs (@cbarrgs)" /></head></html>`;
    expect(parseInstagramFollowers(html)).toBe(2610);
    expect(
      parseInstagramFollowers(
        `<meta content="2.7K Followers, 3 Following" property="og:description">`
      )
    ).toBe(2700);
    expect(parseInstagramFollowers("<html>login wall</html>")).toBeNull();
  });
  it("reads Spotify monthly listeners and YouTube subscribers", () => {
    expect(parseSpotifyListeners("Artist · 65.4K monthly listeners.")).toBe(
      65400
    );
    expect(parseYoutubeSubs('"simpleText":"1.74K subscribers"')).toBe(1740);
  });
});
