import { describe, expect, it } from "vitest";
import { CARLOS, JOE, makeBot } from "./helpers";
import { currentMetric, getChat, postsThisWeek } from "../src/telegram/db";
import { weekStartUtc } from "../src/telegram/time";
import { joeAsk } from "../src/telegram/bot";

describe("joeAsk whole-phrase mapping", () => {
  it.each([
    ["what is the status?", "/status"],
    ["status", "/status"],
    ["show me the log", "/log"],
    ["activity", "/log"],
    ["test mode", "/try"],
    ["try", "/try"],
    ["stop test mode", "/try off"],
    ["try off", "/try off"]
  ])("%s -> %s", (text, cmd) => expect(joeAsk(text)).toBe(cmd));
  it.each([
    "try a darker blue",
    "try adding a bio",
    "log in page is broken",
    "the numbers look wrong on site",
    "update the status section on the site",
    "status bar color is off"
  ])("site request stays a site request: %s", (text) =>
    expect(joeAsk(text)).toBeNull()
  );
});

const kb = (s: { body: Record<string, unknown> }) =>
  (s.body.reply_markup as {
    keyboard?: { text: string }[][];
    remove_keyboard?: boolean;
  }) ?? {};

describe("Joe /try test mode", () => {
  it("/try sends the one-line notice with Carlos's 3-button keyboard", async () => {
    const t = await makeBot();
    await t.text("/try", JOE);
    const [m] = t.sendsTo(JOE);
    expect(m.body.text).toBe(
      "Test mode on. You're seeing what Carlos sees. Send /try off to stop."
    );
    expect(kb(m).keyboard?.[0]).toHaveLength(3);
  });

  it("My numbers works in test mode and reads the real numbers", async () => {
    const t = await makeBot();
    await t.text("/try", JOE);
    await t.text("My numbers", JOE);
    const last = t.msgs(JOE).pop()!;
    expect(last).toContain("Spotify followers: 11,355");
    expect(kb(t.sendsTo(JOE).pop()!).keyboard).toBeTruthy();
  });

  it("test mode persists (survives a fresh Bot on the same db)", async () => {
    const t = await makeBot();
    await t.text("/try", JOE);
    const { Bot } = await import("../src/telegram/bot");
    const bot2 = new Bot({ ...t.bot.d });
    await bot2.handleUpdate({
      update_id: 900,
      message: { message_id: 1, chat: { id: Number(JOE) }, text: "My numbers" }
    });
    expect(t.msgs(JOE).pop()).toContain("Spotify followers");
  });

  it("posting in test mode never changes Carlos's count or /status", async () => {
    const t = await makeBot();
    const ws = weekStartUtc(t.bot.d.now());
    const before = t.bot.statusText();
    await t.text("/try", JOE);
    await t.text("I posted", JOE);
    await t.tap("pl:tiktok", JOE);
    expect(t.msgs(JOE).pop()).toBeTruthy();
    expect(postsThisWeek(t.db, ws)).toBe(0);
    expect(postsThisWeek(t.db, ws, true)).toBe(1);
    expect(t.bot.statusText()).toBe(before);
  });

  it("test metric saves, new songs, mute and setup answers stay off Carlos's data", async () => {
    const t = await makeBot({
      sc: {
        intent: {
          intent: "metric_report",
          lang: "en",
          name: "tiktok_followers",
          value: 999
        }
      }
    });
    await t.text("/try", JOE);
    await t.text("I have 999 on tiktok", JOE);
    expect(currentMetric(t.db, "tiktok_followers")?.value).toBe(242);
    await t.tap("nt", JOE);
    await t.tap("su:face:yes", JOE);
    const carlos = getChat(t.db, CARLOS);
    expect(carlos.mute_until).toBe(0);
    expect(carlos.last_seen).toBe(0);
    expect(
      t.db.all(`SELECT 1 FROM decisions WHERE key IN ('face_ok','ms_ok')`)
    ).toHaveLength(0);
    expect(getChat(t.db, JOE).mute_until).toBeGreaterThan(0);
  });

  it("a new song in test mode adds no real release", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "new_song", lang: "en", title: "Test Song" } }
    });
    const n = () => t.db.all(`SELECT 1 FROM releases WHERE test = 0`).length;
    const before = n();
    await t.text("/try", JOE);
    await t.text("new song Test Song", JOE);
    expect(n()).toBe(before);
    expect(t.db.all(`SELECT 1 FROM releases WHERE test = 1`)).toHaveLength(1);
    expect(t.bot.statusText()).not.toContain("Test Song");
  });

  it("plain text creates no site_request in test mode; /try off restores admin", async () => {
    const t = await makeBot({
      sc: {
        intent: { intent: "site_change", lang: "en", request: "new banner" }
      }
    });
    const q = () => t.db.all(`SELECT 1 FROM site_requests`).length;
    await t.text("/try", JOE);
    await t.text("change the banner", JOE);
    expect(q()).toBe(0);
    await t.text("/try off", JOE);
    const off = t.sendsTo(JOE).pop()!;
    expect(off.body.text).toBe("Test mode off.");
    expect(kb(off).remove_keyboard).toBe(true);
    await t.text("change the banner", JOE);
    expect(q()).toBe(1);
  });

  it("/status /log /say and /try still work as Joe commands in test mode", async () => {
    const t = await makeBot();
    await t.text("/try", JOE);
    await t.text("/status", JOE);
    expect(t.msgs(JOE).pop()).toContain("Spotify followers: base");
    await t.text("/log", JOE);
    expect(t.msgs(JOE).pop()).toContain("Errors:");
    await t.text("/say hi", JOE);
    expect(t.msgs(CARLOS)[0]).toBe("hi");
  });

  it("test mode applies Carlos's 3-line guard; the daily still targets only Carlos", async () => {
    const t = await makeBot({ sc: { chat: "a\nb\nc\nd\ne" } });
    await t.text("/try", JOE);
    await t.text("hello there", JOE);
    expect(t.msgs(JOE).pop()!.split("\n").length).toBeLessThanOrEqual(3);
    await t.bot.tick();
    expect(t.msgs(CARLOS).length).toBeGreaterThan(0);
    expect(t.msgs(JOE).every((m) => !/Heads up/.test(m))).toBe(true);
  });

  it("Carlos's own flow is unaffected while Joe is in test mode", async () => {
    const t = await makeBot();
    await t.text("/try", JOE);
    await t.text("I posted");
    await t.tap("pl:tiktok");
    expect(postsThisWeek(t.db, weekStartUtc(t.bot.d.now()))).toBe(1);
    expect(getChat(t.db, CARLOS).last_seen).toBeGreaterThan(0);
  });
});

describe("Joe plain-English asks", () => {
  it('"what is the status?" -> status reply', async () => {
    const t = await makeBot();
    await t.text("what is the status?", JOE);
    expect(t.msgs(JOE)[0]).toContain("Spotify followers: base");
    expect(t.aiCalls).toHaveLength(0);
  });
  it("log, try on and try off by plain words", async () => {
    const t = await makeBot();
    await t.text("show me the activity", JOE);
    expect(t.msgs(JOE)[0]).toContain("Errors:");
    await t.text("test mode", JOE);
    expect(t.msgs(JOE)[1]).toContain("Test mode on.");
    await t.text("stop test mode", JOE);
    expect(t.msgs(JOE)[2]).toBe("Test mode off.");
  });
  it("edit requests and long text still become site changes", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "site_change", lang: "en", request: "x" } }
    });
    await t.text("update the numbers on the page", JOE);
    await t.text("please put a bigger photo of me on the homepage banner", JOE);
    expect(t.db.all(`SELECT 1 FROM site_requests`)).toHaveLength(2);
  });
});
