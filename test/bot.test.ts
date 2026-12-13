import { describe, expect, it } from "vitest";
import { CARLOS, JOE, MON_NOON, lastButtons, makeBot } from "./helpers";
import { currentMetric } from "../src/telegram/db";
import { laWallToUtc } from "../src/telegram/time";

const lines = (s: string) => s.split("\n").length;

describe("allowlist and webhook handling", () => {
  it("unknown chat gets no reply and no LLM call (acceptance 8)", async () => {
    const t = await makeBot();
    await t.text("hello", "9999");
    await t.tap("nt", "9999");
    expect(t.sent).toHaveLength(0);
    expect(t.aiCalls).toHaveLength(0);
  });
  it("dedupes retried updates", async () => {
    const t = await makeBot();
    const u = {
      update_id: 77,
      message: {
        message_id: 1,
        chat: { id: Number(CARLOS) },
        text: "My numbers"
      }
    };
    await t.bot.handleUpdate(u);
    await t.bot.handleUpdate(u);
    expect(t.msgs()).toHaveLength(1);
  });
});

describe("My numbers (acceptance 1)", () => {
  it("one tap shows the numbers incl. Instagram read line, <=4 lines, flag off", async () => {
    const t = await makeBot({ lane: false });
    await t.text("My numbers");
    const [m] = t.msgs();
    expect(lines(m)).toBeLessThanOrEqual(4);
    expect(m).toContain("Spotify followers: 11,355");
    expect(m).toContain("Instagram: 2,538");
    expect(m).toContain("TikTok: 242");
    expect(m).toContain("No Vengas A llorar: 7,756 plays in 19 days");
    expect(t.aiCalls).toHaveLength(0);
  });
  it("Instagram line also present with the lane on", async () => {
    const t = await makeBot({ lane: true });
    await t.text("mis números");
    expect(t.msgs()[0]).toContain("Instagram: 2,538");
  });
  it("prefers the newest value: scrape over seed, Carlos over scrape on the same day", async () => {
    const t = await makeBot({
      sc: {
        scrape: {
          "instagram.com": `<meta property="og:description" content="2,700 Followers, 1 Following">`
        }
      }
    });
    await t.bot.scrapeDaily("2026-12-14");
    expect(currentMetric(t.db, "instagram_followers")?.value).toBe(2700);
    await t.text("My numbers");
    expect(t.msgs()[0]).toContain("Instagram: 2,700 (↑162)");
  });
  it("a failed public read keeps the last value and logs only parse failures", async () => {
    const t = await makeBot({
      sc: { scrape: { "instagram.com": "<html>login</html>" } }
    });
    await t.bot.scrapeDaily("2026-12-14");
    expect(currentMetric(t.db, "instagram_followers")?.value).toBe(2538);
    const errs = t.db.all(`SELECT * FROM bot_errors`);
    expect(errs).toHaveLength(1);
    const t2 = await makeBot(); // network failure (404): silent
    await t2.bot.scrapeDaily("2026-12-14");
    expect(t2.db.all(`SELECT * FROM bot_errors`)).toHaveLength(0);
    expect(currentMetric(t2.db, "instagram_followers")?.value).toBe(2538);
  });
});

describe("voice, posts and platforms (acceptance 2)", () => {
  it("Spanish voice note logs a TikTok post and replies in Spanish, <=3 lines", async () => {
    const t = await makeBot({
      sc: {
        transcript: { text: "ya subí un video a TikTok", language: "es" },
        intent: { intent: "posted", lang: "es", platforms: ["tiktok"] }
      }
    });
    await t.msg({ voice: { file_id: "v1" } });
    const [m] = t.msgs();
    expect(m).toMatch(/Van 1 esta semana/);
    expect(lines(m)).toBeLessThanOrEqual(3);
    expect(t.db.all(`SELECT platform FROM posts`)).toEqual([
      { platform: "tiktok" }
    ]);
  });
  it("I posted offers TikTok / YouTube / Both when the lane is off", async () => {
    const t = await makeBot({ lane: false });
    await t.text("I posted");
    expect(lastButtons(t.sent)).toEqual(["pl:tiktok", "pl:youtube", "pl:all"]);
    await t.tap("pl:all");
    expect(t.msgs().pop()).toBe("Nice. That's 1 this week.");
    expect(t.db.all(`SELECT platform FROM posts ORDER BY platform`)).toEqual([
      { platform: "tiktok" },
      { platform: "youtube" }
    ]);
  });
  it("lane on adds Instagram and All three", async () => {
    const t = await makeBot({ lane: true });
    await t.text("I posted");
    expect(lastButtons(t.sent)).toEqual([
      "pl:instagram",
      "pl:tiktok",
      "pl:youtube",
      "pl:all"
    ]);
  });
  it("lane off: an Instagram post is never logged and gets one friendly line", async () => {
    const t = await makeBot({
      lane: false,
      sc: { intent: { intent: "posted", lang: "en", platforms: ["instagram"] } }
    });
    await t.text("posted on my insta");
    expect(t.db.all(`SELECT * FROM posts`)).toHaveLength(0);
    expect(t.msgs()[0]).toBe("That one's all yours, I'll stay out of it.");
  });
  it("lane off: if he brings up Instagram in chat, one friendly line, no LLM chat", async () => {
    const t = await makeBot({
      lane: false,
      sc: { intent: { intent: "chat", lang: "en" } }
    });
    await t.text("what should I do on instagram stories?");
    expect(t.msgs()[0]).toBe("That one's all yours, I'll stay out of it.");
  });
  it("lane on: Instagram post is logged", async () => {
    const t = await makeBot({
      lane: true,
      sc: { intent: { intent: "posted", lang: "en", platforms: ["instagram"] } }
    });
    await t.text("posted on instagram");
    expect(t.db.all(`SELECT platform FROM posts`)).toEqual([
      { platform: "instagram" }
    ]);
  });
});

describe("media (acceptance 3 and 4)", () => {
  it("BILINGUAL_CONTENT=false (default): media caption is English only", async () => {
    const t = await makeBot({
      lane: false,
      sc: {
        vision: {
          kind: "story",
          caption_en: "Live from the studio",
          song: "Cadena"
        }
      }
    });
    await t.msg({ video: { file_id: "vid", thumbnail: { file_id: "th" } } });
    const [m] = t.msgs();
    expect(m).toContain("Live from the studio");
    expect(m).not.toMatch(/ES:|EN:|Directo/);
    expect(m).toContain("Cadena");
    expect(lines(m)).toBeLessThanOrEqual(3);
  });
  it("English only: model prompts ask for English and idea has no Spanish lines", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 14, 12) });
    await t.text("Give me an idea");
    const [m] = t.msgs();
    expect(m).toContain('On screen: "Sing it"');
    expect(m).toContain("Caption: In the car");
    expect(m).not.toMatch(/Cántala|En el carro|En pantalla/);
    const sys = JSON.stringify(t.aiCalls.map((c) => c.input));
    expect(sys).toContain("screen_en (words on screen, English");
    expect(sys).not.toContain("caption_es");
  });
  it("English only: Spanish chat still gets a Spanish line but English idea content", async () => {
    const t = await makeBot({
      sc: {
        transcript: { text: "dame una idea", language: "es" },
        intent: { intent: "idea", lang: "es" }
      }
    });
    await t.msg({ voice: { file_id: "v1" } });
    const [m] = t.msgs();
    expect(m).toContain("Caption: In the car");
    expect(m).not.toMatch(/Cántala|En el carro/);
  });
  it("English only: Spanish voice note still gets a Spanish reply", async () => {
    const t = await makeBot({
      sc: {
        transcript: { text: "ya subí un video a TikTok", language: "es" },
        intent: { intent: "posted", lang: "es", platforms: ["tiktok"] }
      }
    });
    await t.msg({ voice: { file_id: "v1" } });
    expect(t.msgs()[0]).toMatch(/Van 1 esta semana/);
  });
  it("tolerates a model idea without any _es fields", async () => {
    const t = await makeBot({
      sc: {
        idea: {
          film: "Film the chorus",
          screen_en: "Sing it",
          caption_en: "Hi"
        }
      }
    });
    await t.text("Give me an idea");
    expect(t.msgs()[0]).toContain("Caption: Hi");
  });
  it("BILINGUAL_CONTENT=true: idea shows ES and EN words on screen", async () => {
    const t = await makeBot({ bilingual: true });
    await t.text("Give me an idea");
    expect(t.msgs()[0]).toContain('On screen: "Cántala" / "Sing it"');
    expect(JSON.stringify(t.aiCalls.map((c) => c.input))).toContain(
      "caption_es"
    );
  });
  it("BILINGUAL_CONTENT=true: story video -> ES+EN caption + song, no Instagram wording", async () => {
    const t = await makeBot({
      bilingual: true,
      lane: false,
      sc: {
        vision: {
          kind: "story",
          caption_es: "Directo del estudio",
          caption_en: "Live from the studio",
          song: "Cadena"
        }
      }
    });
    await t.msg({ video: { file_id: "vid", thumbnail: { file_id: "th" } } });
    const [m] = t.msgs();
    expect(m).toContain("ES: Directo del estudio");
    expect(m).toContain("EN: Live from the studio");
    expect(m).toContain("Cadena");
    expect(lines(m)).toBeLessThanOrEqual(3);
    expect(m).not.toMatch(/instagram|stor(y|ies)|reel/i);
    expect(m).toMatch(/TikTok or YouTube Shorts/);
  });
  it("lane on: original Reel/TikTok line", async () => {
    const t = await makeBot({
      lane: true,
      sc: {
        vision: {
          kind: "story",
          caption_es: "Hola",
          caption_en: "Hi",
          song: "Cadena"
        }
      }
    });
    await t.msg({ photo: [{ file_id: "p1" }, { file_id: "p2" }] });
    expect(t.msgs()[0]).toContain(
      "If you want, post this same clip as a Reel and on TikTok. Here's a caption you can paste."
    );
  });
  it("model captions that sneak in Instagram wording are replaced when the lane is off", async () => {
    const t = await makeBot({
      lane: false,
      sc: {
        vision: {
          kind: "story",
          caption_es: "Para tu Story",
          caption_en: "For your Instagram",
          song: "Cadena"
        },
        caption: { es: "Hola", en: "Hello" }
      }
    });
    await t.msg({ photo: [{ file_id: "p1" }] });
    expect(t.msgs()[0]).not.toMatch(/instagram|story/i);
  });
  it("screenshot: reads back one line, saves only on Yes, My numbers shows it", async () => {
    const t = await makeBot({
      sc: {
        vision: { kind: "stats", metric: "spotify_followers", value: 12040 }
      }
    });
    await t.msg({ photo: [{ file_id: "p1" }] });
    expect(t.msgs()[0]).toBe("Got it: 12,040 Spotify followers. Right?");
    expect(lastButtons(t.sent)).toEqual(["cf:y", "cf:n"]);
    expect(currentMetric(t.db, "spotify_followers")?.value).toBe(11355);
    await t.tap("cf:y");
    await t.text("My numbers");
    expect(t.msgs().pop()).toContain("Spotify followers: 12,040 (↑685)");
  });
  it("screenshot: No saves nothing", async () => {
    const t = await makeBot({
      sc: { vision: { kind: "stats", metric: "tiktok_followers", value: 300 } }
    });
    await t.msg({ photo: [{ file_id: "p1" }] });
    await t.tap("cf:n");
    expect(currentMetric(t.db, "tiktok_followers")?.value).toBe(242);
  });
  it("Instagram screenshot is read back with Yes/No (read-only) when the lane is off", async () => {
    const t = await makeBot({
      lane: false,
      sc: {
        vision: { kind: "stats", metric: "instagram_followers", value: 2710 }
      }
    });
    await t.msg({ photo: [{ file_id: "p1" }] });
    expect(t.msgs()[0]).toBe("Got it: 2,710 Instagram followers. Right?");
    await t.tap("cf:y");
    expect(currentMetric(t.db, "instagram_followers")?.value).toBe(2710);
  });
  it("Instagram number reported in text is saved", async () => {
    const t = await makeBot({
      sc: {
        intent: {
          intent: "metric_report",
          lang: "en",
          name: "instagram_followers",
          value: 2650
        }
      }
    });
    await t.text("I have 2650 on instagram");
    expect(currentMetric(t.db, "instagram_followers")?.value).toBe(2650);
  });
});

describe("new song (acceptance 5)", () => {
  it("3 checkboxes, one Friday tip, No ends it", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "new_song", lang: "en", weekday: "Wednesday" } }
    });
    await t.text("new song Wednesday");
    const first = t.sendsTo()[0];
    const kb = (
      first.body.reply_markup as { inline_keyboard: { text: string }[][] }
    ).inline_keyboard;
    expect(kb).toHaveLength(3);
    expect(kb[0][0].text).toContain("Pin it on your Spotify profile");
    expect(kb[1][0].text).toContain("Post one clip of the best 15 seconds");
    expect(kb[2][0].text).toContain("Send Joe the DistroKid link");
    expect(t.msgs()[1]).toBe(
      "Fridays get more people hearing it. Want Friday instead?"
    );
    expect(lastButtons(t.sent)).toHaveLength(2);
    await t.tap(lastButtons(t.sent).find((b) => b.startsWith("tip:n"))!);
    expect(t.msgs()).toHaveLength(3);
    expect(t.msgs()[2]).toBe("OK, your day it is.");
    const row = t.db.all<{ release_date: string; weekday: string }>(
      `SELECT release_date, weekday FROM releases ORDER BY id DESC LIMIT 1`
    )[0];
    expect(row.weekday).toBe("Wednesday");
    expect(row.release_date).toBe("2026-12-16");
  });
  it("checkbox taps toggle", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "new_song", lang: "en", weekday: "Friday" } }
    });
    await t.text("new song friday");
    expect(t.msgs()).toHaveLength(1); // Friday release: no tip
    const id = t.db.all<{ id: number }>(`SELECT MAX(id) AS id FROM releases`)[0]
      .id;
    await t.tap(`ck:${id}:1`);
    const edit = t.sent.find((s) => s.method === "editMessageReplyMarkup")!;
    expect(JSON.stringify(edit.body)).toContain("✅ Post one clip");
  });
});

describe("daily message (acceptance 6)", () => {
  it("first tick sends the intro with the three-button keyboard, once", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 14, 12) });
    await t.bot.tick();
    await t.bot.tick();
    const m = t.sendsTo();
    expect(m).toHaveLength(1);
    expect(String(m[0].body.text)).toContain("I'm your music helper");
    const km = m[0].body.reply_markup as {
      keyboard: { text: string }[][];
      is_persistent: boolean;
    };
    expect(km.is_persistent).toBe(true);
    expect(km.keyboard[0].map((b) => b.text)).toEqual([
      "My numbers",
      "Give me an idea",
      "I posted"
    ]);
  });
  it("daily message is English even when the chat language is Spanish", async () => {
    const t = await makeBot({
      now: laWallToUtc(2026, 12, 13, 12),
      sc: {
        transcript: { text: "ya subí un video a TikTok", language: "es" },
        intent: { intent: "posted", lang: "es", platforms: ["tiktok"] }
      }
    });
    await t.bot.tick(); // intro
    await t.msg({ voice: { file_id: "v1" } });
    expect(t.msgs().pop()).toMatch(/Van 1 esta semana/);
    t.sent.length = 0;
    t.setNow(laWallToUtc(2026, 12, 14, 11, 0));
    await t.bot.tick();
    expect(t.msgs()[0]).toBe(
      "OK showing your face in videos, even for 2 seconds?"
    );
    expect(lastButtons(t.sent)).toContain("su:face:y");
  });
  it("sends exactly one message at 11:00 LA, Not today mutes 24h", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 13, 12) });
    await t.bot.tick(); // intro Sunday
    t.sent.length = 0;
    t.setNow(laWallToUtc(2026, 12, 14, 10, 50));
    await t.bot.tick();
    expect(t.sendsTo()).toHaveLength(0);
    t.setNow(laWallToUtc(2026, 12, 14, 11, 0));
    await t.bot.tick();
    await t.bot.tick();
    expect(t.sendsTo()).toHaveLength(1);
    // Day 1 after intro = setup question face
    expect(t.msgs()[0]).toBe(
      "OK showing your face in videos, even for 2 seconds?"
    );
    expect(lastButtons(t.sent)).toEqual([
      "su:face:y",
      "su:face:n",
      "su:face:l",
      "nt"
    ]);
    t.setNow(laWallToUtc(2026, 12, 14, 11, 5));
    await t.tap("nt");
    t.setNow(laWallToUtc(2026, 12, 15, 11, 0));
    await t.bot.tick();
    expect(t.msgs().filter((m) => m.includes("Microsoft"))).toHaveLength(0);
    t.setNow(laWallToUtc(2026, 12, 15, 11, 15));
    await t.bot.tick();
    expect(t.msgs().pop()).toContain("Microsoft ads");
  });
  it("never sends in quiet hours", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 14, 22) });
    await t.bot.tick();
    expect(t.sendsTo()).toHaveLength(0);
  });
  it("Monday idea, no Instagram wording with the lane off; day 7 replaces it", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 7, 12) });
    await t.bot.tick(); // intro on a Monday
    t.db.run(`UPDATE chat_state SET setup_step = 2`);
    t.sent.length = 0;
    t.setNow(laWallToUtc(2026, 12, 14, 11, 0));
    await t.bot.tick();
    expect(t.msgs()[0]).toContain("🎬");
    expect(t.msgs()[0]).not.toMatch(/instagram|stor(y|ies)|reel/i);
    expect(lines(t.msgs()[0])).toBeLessThanOrEqual(3);
    // Friday 2026-12-18 is day 7 of the 12-11 single: the plays question replaces Friday's numbers
    t.sent.length = 0;
    t.setNow(laWallToUtc(2026, 12, 18, 11, 0));
    await t.bot.tick();
    expect(t.msgs()).toEqual([
      "How many plays does your new song have now? Send the number or a screenshot."
    ]);
    await t.text("6100");
    const rel = t.db.all<{ day7_plays: number }>(
      `SELECT day7_plays FROM releases WHERE release_date = '2026-12-11'`
    );
    expect(rel[0].day7_plays).toBe(6100);
  });
  it("Friday: compact numbers + screenshot ask, 3 lines, Instagram read-only line included", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 4, 12) });
    await t.bot.tick();
    t.db.run(`UPDATE chat_state SET setup_step = 2`);
    t.sent.length = 0;
    t.setNow(laWallToUtc(2026, 12, 11, 11, 0));
    await t.bot.tick();
    const m = t.msgs()[0];
    expect(lines(m)).toBe(3);
    expect(m).toContain("Instagram 2,538");
    expect(m).toContain("Spotify for Artists");
  });
  it("3 posts this week -> thumbs up on a Tuesday", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 7, 12) });
    await t.bot.tick();
    t.db.run(`UPDATE chat_state SET setup_step = 2`);
    for (let i = 0; i < 3; i++)
      t.db.run(
        `INSERT INTO posts (platform, ts) VALUES ('tiktok', ?)`,
        `2026-12-15T0${i}:00:00.000Z`
      );
    t.sent.length = 0;
    t.setNow(laWallToUtc(2026, 12, 15, 11, 0));
    await t.bot.tick();
    expect(t.msgs()).toEqual(["👍"]);
  });
  it("alerts Joe once after 7 days of silence, and sends the Friday summary", async () => {
    const t = await makeBot({ now: laWallToUtc(2026, 12, 4, 12) });
    await t.bot.tick();
    t.setNow(laWallToUtc(2026, 12, 11, 12, 30));
    await t.bot.tick();
    await t.bot.tick();
    const joe = t.msgs(JOE);
    expect(joe.filter((m) => m.startsWith("Heads up"))).toHaveLength(1);
    expect(joe.filter((m) => m.startsWith("Friday summary"))).toHaveLength(1);
  });
});

describe("guard integration (acceptance 7 and 10)", () => {
  it("LLM chat text with banned wording or slash commands is replaced", async () => {
    const t = await makeBot({ sc: { chat: "Check /status for your metrics" } });
    await t.text("hello there friend");
    expect(t.msgs()[0]).toBe("I didn't catch that. Try again or tap a button.");
  });
  it("LLM chat reply is cut to 3 lines", async () => {
    const t = await makeBot({ sc: { chat: "a\nb\nc\nd\ne" } });
    await t.text("hello there friend");
    expect(t.msgs()[0]).toBe("a\nb\nc");
  });
  it("can you post this for me -> one line, posting is his, caption offered", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "ask_to_post", lang: "en" } }
    });
    await t.text("can you post this for me?");
    const m = t.msgs()[0];
    expect(lines(m)).toBe(1);
    expect(m).toContain("Posting is all yours");
    expect(m).toContain("caption");
    expect(lastButtons(t.sent)).toEqual(["cap:y", "cap:n"]);
  });
  it("intent parse failure -> friendly fallback, nothing else happens", async () => {
    const t = await makeBot({ sc: { intent: "bad" } });
    await t.text("asdf qwer zxcv");
    expect(t.msgs()).toEqual([
      "I didn't catch that. Try again or tap a button."
    ]);
  });
  it("an exception is never shown; it is logged for Joe", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "new_song", lang: "en" } }
    });
    t.db.run(`DROP TABLE releases`);
    await t.text("new song");
    expect(t.msgs()).toEqual([
      "I didn't catch that. Try again or tap a button."
    ]);
    expect(t.db.all(`SELECT * FROM bot_errors`).length).toBeGreaterThan(0);
  });
  it("Spanish metric reply stays in Spanish", async () => {
    const t = await makeBot({
      sc: {
        intent: {
          intent: "metric_report",
          lang: "es",
          name: "tiktok_followers",
          value: 300
        }
      }
    });
    await t.text("tengo 300 en tiktok");
    expect(t.msgs()[0]).toBe("Guardado: 300 seguidores en TikTok.");
  });
});

describe("Joe-only commands", () => {
  it("/status shows Instagram goal with the current value as read-only, and the singles table", async () => {
    const t = await makeBot({ lane: false });
    await t.text("/status", JOE);
    const m = t.msgs(JOE)[0];
    expect(m).toContain(
      "Instagram followers (read-only): base 2,538 -> now 2,538 / target 4,000 (0%)"
    );
    expect(m).toContain("Spotify followers: base 11,355");
    expect(m).toContain("No Vengas A llorar 2026-10-23");
    expect(m).toContain("(title unknown) 2026-12-11");
    expect(m).not.toContain("paused");
  });
  it("/log shows activity and errors", async () => {
    const t = await makeBot();
    await t.text("/log", JOE);
    expect(t.msgs(JOE)[0]).toContain("Errors:");
  });
  it("/log shows Carlos's intro state and logs every message sent to him", async () => {
    const t = await makeBot();
    await t.text("/log", JOE);
    expect(t.msgs(JOE)[0]).toContain("Carlos: intro not sent");
    await t.bot.tick(); // intro goes out (not quiet hours)
    await t.text("/log", JOE);
    const log = t.msgs(JOE)[1];
    expect(log).toContain("Carlos: intro sent");
    expect(log).toMatch(/ sent /);
  });
  it("/say goes to Carlos through the guard", async () => {
    const t = await makeBot();
    await t.text("/say hi Carlos\nline2\nline3\nline4", JOE);
    expect(t.msgs(CARLOS)[0]).toBe("hi Carlos\nline2\nline3");
    await t.text("/say try /status", JOE);
    expect(t.msgs(CARLOS)[1]).toBe(
      "I didn't catch that. Try again or tap a button."
    );
  });
  it("commands typed by Carlos are plain text, not Joe commands", async () => {
    const t = await makeBot({ sc: { chat: "Hi!" } });
    await t.text("/status");
    expect(t.msgs(CARLOS)[0]).toBe("Hi!");
    expect(t.msgs(JOE)).toHaveLength(0);
  });
});

describe("website-change relay queue", () => {
  it("queues a site change, replies in 3 lines or fewer, and serves it oldest-first", async () => {
    const t = await makeBot({
      sc: {
        intent: {
          intent: "site_change",
          lang: "en",
          request: "change the hero title"
        }
      }
    });
    await t.text("can you change the hero title");
    expect(t.msgs()[0]).toBe(
      "Got it, I'm passing that to the website builder. I'll tell you when it's done."
    );
    const job = t.bot.relayNext()!;
    expect(job).toMatchObject({
      text: "change the hero title",
      lang: "en",
      file_ids: []
    });
    expect(Object.keys(job).sort()).toEqual(["file_ids", "id", "lang", "text"]);
    expect(t.bot.relayNext()).toBeNull();
    const r = await t.bot.relayReply({
      id: job.id,
      text: "On it",
      done: false
    });
    expect(r.status).toBe(200);
    expect(t.msgs().pop()).toBe("On it");
    const d = await t.bot.relayReply({
      id: job.id,
      text: "l1\nl2\nl3\nl4\nl5\nl6\nl7",
      done: true
    });
    expect(d.status).toBe(200);
    expect(t.msgs().pop()!.split("\n")).toHaveLength(6);
    expect(
      (await t.bot.relayReply({ id: job.id, text: "again", done: true })).status
    ).toBe(409);
    expect(
      (await t.bot.relayReply({ id: 999, text: "x", done: true })).status
    ).toBe(404);
  });
  it("voice note site request stores the file id; Joe can queue too", async () => {
    const t = await makeBot({
      sc: {
        transcript: { text: "change the footer", language: "en" },
        intent: {
          intent: "site_change",
          lang: "en",
          request: "change the footer"
        }
      }
    });
    await t.msg({ voice: { file_id: "voice9" } });
    expect(t.bot.relayNext()!.file_ids).toEqual(["voice9"]);
    await t.text("change the footer", JOE);
    expect(t.bot.relayNext()!.text).toBe("change the footer");
  });
  it("relay replies cannot carry slash commands to Carlos", async () => {
    const t = await makeBot({
      sc: { intent: { intent: "site_change", lang: "en", request: "x" } }
    });
    await t.text("fix x");
    const job = t.bot.relayNext()!;
    await t.bot.relayReply({ id: job.id, text: "run /deploy now", done: true });
    expect(t.msgs().pop()).toBe(
      "I didn't catch that. Try again or tap a button."
    );
  });
});

describe("unused import guard", () => {
  it("MON_NOON is a Monday in LA", () => {
    expect(new Date(MON_NOON).toISOString()).toBe("2026-12-14T20:00:00.000Z");
  });
});

describe("live-smoke fixes", () => {
  it("Catalan-detected voice note is re-run as Spanish and logs a TikTok post", async () => {
    const t = await makeBot({
      sc: {
        transcript: { text: "garbled", language: "ca" },
        transcriptEs: {
          text: "Ya se envío un video a TikTok.",
          language: "es"
        },
        intent: { intent: "posted", lang: "es", platforms: ["tiktok"] }
      }
    });
    await t.msg({ voice: { file_id: "v1" } });
    expect(t.msgs()[0]).toMatch(/Van 1 esta semana/);
  });
  it("vision alias best_song picks the song", async () => {
    const t = await makeBot({
      sc: {
        vision: {
          kind: "story",
          caption_es: "Hola",
          caption_en: "Hi",
          best_song: "Cadena",
          junk: 1
        }
      }
    });
    await t.msg({ photo: [{ file_id: "p1" }] });
    expect(t.msgs()[0]).toContain("Cadena");
  });
  it("oversize Telegram file (file_size) fails soft", async () => {
    const t = await makeBot({ sc: { fileSize: 11 * 1024 * 1024 } });
    await t.msg({ photo: [{ file_id: "p1" }] });
    expect(t.msgs()[0]).toBe("I didn't catch that. Try again or tap a button.");
    expect(t.aiCalls).toHaveLength(0);
  });
  it("oversize Telegram file (Content-Length) fails soft", async () => {
    const t = await makeBot({
      sc: { fileContentLength: String(11 * 1024 * 1024) }
    });
    await t.msg({ voice: { file_id: "v1" } });
    expect(t.msgs()[0]).toBe("I didn't catch that. Try again or tap a button.");
  });
  it("oversize scrape body is ignored", async () => {
    const t = await makeBot({
      sc: {
        scrape: { "instagram.com": "<html>1,234 Followers</html>" },
        scrapeContentLength: String(11 * 1024 * 1024)
      }
    });
    await t.bot.scrapeDaily("2026-12-14");
    expect(currentMetric(t.db, "instagram_followers")?.value).toBe(2538);
  });
  it("relay reply blocks Instagram write wording but keeps read wording", async () => {
    const t = await makeBot({ lane: false });
    t.db.run(
      `INSERT INTO site_requests (chat_id, text, lang, file_ids, status, ts) VALUES (?,?,?,?,?,?)`,
      CARLOS,
      "x",
      "en",
      "[]",
      "working",
      1
    );
    const id = t.db.all<{ id: number }>(`SELECT id FROM site_requests`)[0].id;
    await t.bot.relayReply({
      id,
      text: "Done. Now post a Story about it",
      done: false
    });
    expect(t.msgs().pop()).toBe(
      "I didn't catch that. Try again or tap a button."
    );
    await t.bot.relayReply({
      id,
      text: "Footer updated. Instagram link added.",
      done: true
    });
    expect(t.msgs().pop()).toContain("Instagram link");
  });
});

describe("currentMetric precedence", () => {
  it("fresh Carlos report beats a newer scrape; stale one does not; seed last", async () => {
    const t = await makeBot();
    const db = t.db;
    db.run(`DELETE FROM metrics WHERE name = 'youtube_subs'`);
    const ins = (v: number, src: string, d: string) =>
      db.run(
        `INSERT INTO metrics (name,value,source,as_of) VALUES ('youtube_subs',?,?,?)`,
        v,
        src,
        d
      );
    ins(1, "seed", "2026-12-14");
    expect(currentMetric(db, "youtube_subs", "2026-12-14")?.value).toBe(1);
    ins(100, "scrape", "2026-11-01");
    expect(currentMetric(db, "youtube_subs", "2026-12-14")?.value).toBe(100);
    ins(90, "carlos", "2026-11-20");
    ins(120, "scrape", "2026-12-14");
    expect(currentMetric(db, "youtube_subs", "2026-12-14")?.value).toBe(90);
    // carlos report ages past 30 days: newest wins
    expect(currentMetric(db, "youtube_subs", "2026-12-25")?.value).toBe(120);
  });
});
