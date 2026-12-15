import { describe, expect, it } from "vitest";
import { JOE, makeBot } from "./helpers";
import { laWallToUtc } from "../src/telegram/time";

const lines = (s: string) => s.split("\n").length;

describe("My numbers shows Spotify monthly listeners", () => {
  it("adds listeners to the Spotify line and stays within 4 lines", async () => {
    const t = await makeBot();
    await t.text("My numbers");
    const [m] = t.msgs();
    expect(m).toContain("Spotify followers: 11,355 · 65,400 listening monthly");
    expect(lines(m)).toBeLessThanOrEqual(4);
  });

  it("Spanish wording", async () => {
    const t = await makeBot();
    await t.text("mis números");
    expect(t.msgs()[0]).toContain("65,400 te escuchan al mes");
  });

  it("uses the daily public read when there is one", async () => {
    const t = await makeBot({
      sc: {
        scrape: { "open.spotify.com": "<div>70.1K monthly listeners</div>" }
      }
    });
    await t.bot.scrapeDaily("2026-12-14");
    await t.text("My numbers");
    expect(t.msgs()[0]).toContain("70,100 listening monthly");
  });

  it("drops the listeners part when the newest value is over 14 days old", async () => {
    const t = await makeBot({ now: laWallToUtc(2027, 1, 10, 12) });
    await t.text("My numbers");
    const [m] = t.msgs();
    expect(m).toContain("Spotify followers: 11,355");
    expect(m).not.toContain("listening monthly");
  });
});

describe("Joe's free-text numbers question", () => {
  it("answers with the /status numbers instead of the help line", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "numbers", lang: "en" } }
    });
    await t.text("How many listeners does cbarrgs have on Spotify", JOE);
    const m = t.msgs(JOE).pop()!;
    expect(m).toContain("Spotify monthly listeners: 65,400");
    expect(m).not.toContain("Or tell me a website change");
  });

  it("anything else still gets the help line", async () => {
    const t = await makeBot({ sc: { intent: { intent: "chat", lang: "en" } } });
    await t.text("hey there", JOE);
    expect(t.msgs(JOE).pop()).toContain("Or tell me a website change");
  });
});
