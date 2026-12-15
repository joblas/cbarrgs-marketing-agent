import { z } from "zod";
import { aiJson, aiText, transcribe, type AiLike } from "./ai";
import { MediaSchema, visionMessages } from "./vision";
import {
  buildCopy,
  BUTTON_ALIASES,
  KEYBOARD_LABELS,
  METRIC_LABEL,
  n as fmtN,
  type Idea,
  type NumbersData,
  type Platform
} from "./copy";
import {
  INSTAGRAM_HANDLE,
  KNOWN_SONGS,
  LAPSE_DAYS,
  MODELS,
  SPOTIFY_ARTIST_URL,
  BILINGUAL_CONTENT,
  type Lang
} from "./config";
import {
  addHistory,
  baselineOf,
  currentMetric,
  getChat,
  getDecision,
  logActivity,
  logError,
  postsThisWeek,
  recentHistory,
  saveMetric,
  setDecision,
  updateChat,
  type Db
} from "./db";
import { dueCheckFor, pickAndRenderDaily } from "./daily-run";
import { classifyIntent, type Intent } from "./intent";
import {
  findNumber,
  parseInstagramFollowers,
  parseSpotifyListeners,
  parseYoutubeSubs
} from "./parse";
import { botSystemPrompt } from "./prompt";
import {
  createTg,
  readCapped,
  type InlineButton,
  type ReplyMarkup,
  type TgFetch
} from "./tg";
import { guardText, violates, SAFE_FALLBACK } from "./guard";
import {
  addDaysKey,
  dailyDue,
  isQuietHours,
  laParts,
  nextWeekdayKey,
  weekdayOfKey,
  weekStartUtc
} from "./time";

export type BotCfg = {
  token: string;
  carlosChatId?: string;
  joeChatId?: string;
  instagramLane: boolean;
  /** Defaults to BILINGUAL_CONTENT. */
  bilingual?: boolean;
  youtubeChannelUrl?: string;
};

export type BotDeps = {
  db: Db;
  cfg: BotCfg;
  ai: AiLike;
  fetch: TgFetch;
  now: () => number;
};

type TgFile = { file_id: string };
export type TgMessage = {
  message_id: number;
  chat: { id: number | string };
  from?: { language_code?: string };
  text?: string;
  caption?: string;
  voice?: TgFile;
  audio?: TgFile;
  photo?: TgFile[];
  video?: TgFile & { thumbnail?: TgFile; thumb?: TgFile };
  video_note?: TgFile & { thumbnail?: TgFile };
  animation?: TgFile & { thumbnail?: TgFile };
};
export type TgUpdate = {
  update_id?: number;
  message?: TgMessage;
  callback_query?: {
    id: string;
    data?: string;
    message?: {
      message_id: number;
      chat: { id: number | string };
      reply_markup?: { inline_keyboard?: InlineButton[][] };
    };
  };
};

type Role = "carlos" | "joe";

const KEYBOARD: ReplyMarkup = {
  keyboard: [
    [
      { text: KEYBOARD_LABELS.numbers },
      { text: KEYBOARD_LABELS.idea },
      { text: KEYBOARD_LABELS.posted }
    ]
  ],
  is_persistent: true,
  resize_keyboard: true
};

const EN_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
];
const ES_DAYS = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado"
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .trim();

export function detectLang(text: string, tgLang?: string): Lang {
  if (
    /[¿¡áéíóúñ]/i.test(text) ||
    /\b(el|la|los|las|que|ya|subi|sube|subí|hola|gracias|cancion|nueva|quiero|dame|mis|una|para|con|hoy|video|publique|cuantos|hice)\b/i.test(
      norm(text)
    )
  )
    return "es";
  if (/\b(the|my|i|you|new|song|posted|what|can|please)\b/i.test(text))
    return "en";
  return tgLang?.startsWith("es") ? "es" : "en";
}

function weekdayFromName(s: string): number | null {
  const t = norm(s);
  for (let i = 0; i < 7; i++) {
    if (
      t.startsWith(norm(EN_DAYS[i]).slice(0, 3)) ||
      t.startsWith(norm(ES_DAYS[i]).slice(0, 3))
    )
      return i;
  }
  return null;
}

const inline = (rows: InlineButton[][]): ReplyMarkup => ({
  inline_keyboard: rows
});
const btn = (text: string, data: string): InlineButton => ({
  text,
  callback_data: data
});

const IdeaSchema = z.object({
  film: z.string(),
  screen_es: z.string().nullish(),
  screen_en: z.string(),
  caption_es: z.string().nullish(),
  caption_en: z.string()
});
const CaptionSchema = z.object({ es: z.string().nullish(), en: z.string() });

/** "My numbers" shows monthly listeners only when the newest value is this recent. */
const LISTENERS_FRESH_DAYS = 14;

export class Bot {
  readonly tg;
  constructor(readonly d: BotDeps) {
    this.tg = createTg(d.cfg.token, d.fetch);
  }

  // ---- identity / output ------------------------------------------------

  roleOf(chatId: string | number | undefined): Role | null {
    if (chatId === undefined) return null;
    const id = String(chatId);
    if (this.d.cfg.carlosChatId && id === this.d.cfg.carlosChatId)
      return "carlos";
    if (this.d.cfg.joeChatId && id === this.d.cfg.joeChatId) return "joe";
    return null;
  }

  /**
   * Joe's /try test mode: his chat behaves exactly like Carlos's, but every
   * write is tagged test (metrics source 'test', posts/releases test=1) or
   * namespaced (decision keys 't:'), so Carlos's data never changes. Derived
   * from the chat id on every call, so concurrent updates cannot race.
   */
  private isTest(id: string): boolean {
    return (
      !!this.d.cfg.joeChatId &&
      id === this.d.cfg.joeChatId &&
      getDecision(this.d.db, "try_mode") === "1"
    );
  }

  private asCarlos(role: Role, id: string): boolean {
    return role === "carlos" || this.isTest(id);
  }

  /** Decision key: namespaced for the test chat. */
  private dk(id: string, key: string): string {
    return this.isTest(id) ? `t:${key}` : key;
  }

  private get bilingual(): boolean {
    return this.d.cfg.bilingual ?? BILINGUAL_CONTENT;
  }

  private copy(lang: Lang) {
    return buildCopy(lang, this.d.cfg.instagramLane, this.bilingual);
  }

  /** Every outbound message goes through here. Carlos's go through guardText. */
  async send(
    chatId: string,
    text: string,
    o: {
      lang: Lang;
      rows?: InlineButton[][];
      maxLines?: number;
      allowIg?: boolean;
      /** Admin text: no guard, no keyboard (Joe only). */
      raw?: boolean;
    }
  ): Promise<string> {
    const role = this.roleOf(chatId);
    if (!role) throw new Error("refusing to send to a non-allowlisted chat");
    const asC = !o.raw && this.asCarlos(role, chatId);
    let out = text;
    if (asC) {
      out = guardText(text, {
        lang: o.lang,
        maxLines: o.maxLines ?? 3,
        instagramLane: this.d.cfg.instagramLane,
        allowInstagramRead: o.allowIg
      });
    }
    const markup = o.rows ? inline(o.rows) : asC ? KEYBOARD : undefined;
    await this.tg.sendMessage(chatId, out, markup);
    if (asC) {
      addHistory(this.d.db, chatId, "assistant", out, this.d.now());
      this.log("sent", out.split("\n")[0].slice(0, 60), chatId);
    }
    return out;
  }

  private err(place: string, e: unknown) {
    logError(this.d.db, this.d.now(), place, e);
  }

  private log(kind: string, detail: string, id?: string) {
    const t = id !== undefined && this.isTest(id) ? "[test] " : "";
    logActivity(this.d.db, this.d.now(), kind, t + detail);
  }

  // ---- entry point --------------------------------------------------------

  async handleUpdate(update: TgUpdate): Promise<void> {
    const chatId =
      update.message?.chat.id ?? update.callback_query?.message?.chat.id;
    const role = this.roleOf(chatId);
    if (!role || chatId === undefined) return; // unknown chat: silent, no LLM
    const id = String(chatId);
    const { db } = this.d;
    if (typeof update.update_id === "number") {
      const seen = db.all(
        `SELECT 1 AS x FROM processed_updates WHERE update_id = ?`,
        update.update_id
      );
      if (seen.length) return;
      db.run(
        `INSERT INTO processed_updates (update_id) VALUES (?)`,
        update.update_id
      );
      db.run(
        `DELETE FROM processed_updates WHERE update_id < ?`,
        update.update_id - 2000
      );
    }
    if (role === "carlos")
      updateChat(db, id, { last_seen: this.d.now(), lapse_alerted: 0 });
    const lang = getChat(db, id).lang;
    try {
      if (update.callback_query)
        await this.onCallback(role, id, update.callback_query);
      else if (update.message) await this.onMessage(role, id, update.message);
    } catch (e) {
      this.err("handleUpdate", e);
      try {
        if (this.asCarlos(role, id))
          await this.send(id, SAFE_FALLBACK[lang], { lang });
        else await this.send(id, "Something failed. Check /log.", { lang });
      } catch (e2) {
        this.err("handleUpdate.notify", e2);
      }
    }
  }

  // ---- messages -------------------------------------------------------------

  private async onMessage(role: Role, id: string, msg: TgMessage) {
    const { db } = this.d;
    let text = (msg.text ?? msg.caption ?? "").trim();
    let lang: Lang = detectLang(text, msg.from?.language_code);
    const voiceId = msg.voice?.file_id ?? msg.audio?.file_id;
    if (voiceId) {
      const bytes = await this.tg.download(voiceId);
      const t = await transcribe(this.d.ai, bytes);
      text = t.text;
      if (!text) {
        await this.send(id, SAFE_FALLBACK[getChat(db, id).lang], {
          lang: getChat(db, id).lang
        });
        return;
      }
      lang =
        t.language?.toLowerCase().startsWith("es") ||
        t.language?.toLowerCase().startsWith("spa")
          ? "es"
          : detectLang(text, msg.from?.language_code);
    }
    // Joe's four commands always work, even in test mode.
    const joeCmd =
      role === "joe" &&
      (/^\/(try|status|log|say)(?:@\w+)?(?:\s|$)/i.test(text) ||
        joeAsk(text) === "/try off");
    if (role === "joe" && (joeCmd || !this.isTest(id)))
      return this.onJoe(id, msg, text, lang, voiceId);
    if (text) updateChat(db, id, { lang });
    if (!text) lang = getChat(db, id).lang;
    if (text) addHistory(db, id, "user", text, this.d.now());

    const C = this.copy(lang);
    // Commands from Carlos are plain text, except the Telegram "start" tap.
    if (/^\/start\b/i.test(text)) {
      const st = getChat(db, id);
      if (!st.intro_sent) await this.sendIntro(id, lang);
      else await this.send(id, C.startHint, { lang });
      return;
    }
    const hasMedia = !!(
      msg.photo?.length ||
      msg.video ||
      msg.video_note ||
      msg.animation
    );
    // Caption that asks for a website change wins over the media flow.
    if (hasMedia && text) {
      const intent = await classifyIntent(this.d.ai, text, this.today());
      if (intent?.intent === "site_change")
        return this.queueSite(id, intent.request ?? text, lang, mediaIds(msg));
      return this.onMedia(id, msg, lang);
    }
    if (hasMedia) return this.onMedia(id, msg, lang);
    if (!text) return;

    const key = norm(text);
    if (BUTTON_ALIASES.numbers.includes(key)) return this.sendNumbers(id, lang);
    if (BUTTON_ALIASES.idea.includes(key)) return this.sendIdea(id, lang);
    if (BUTTON_ALIASES.posted.includes(key)) return this.askPlatform(id, lang);

    const awaiting = getDecision(db, this.dk(id, "awaiting_plays"));
    if (awaiting && text.length < 40) {
      const num = findNumber(text);
      if (num !== null) {
        this.applyPlays(num, id);
        await this.send(id, C.playsSaved, { lang });
        return;
      }
    }

    const intent = await classifyIntent(this.d.ai, text, this.today());
    if (!intent) {
      await this.send(id, C.didntCatch, { lang });
      return;
    }
    await this.dispatch(id, text, intent, voiceId ? [voiceId] : []);
  }

  private today() {
    const p = laParts(this.d.now());
    return { dateKey: p.dateKey, weekdayName: EN_DAYS[p.weekday] };
  }

  private async dispatch(
    id: string,
    text: string,
    intent: Intent,
    fileIds: string[]
  ) {
    const lang: Lang = intent.lang;
    updateChat(this.d.db, id, { lang });
    const C = this.copy(lang);
    const ig = this.d.cfg.instagramLane;
    this.log("intent", intent.intent, id);
    switch (intent.intent) {
      case "numbers":
        return this.sendNumbers(id, lang);
      case "idea":
        return this.sendIdea(id, lang);
      case "goal":
        return this.sendGoal(id, lang);
      case "posted": {
        const pl = (intent.platforms ?? []) as Platform[];
        if (!pl.length) return this.askPlatform(id, lang);
        return this.logPosts(id, lang, pl);
      }
      case "new_song":
        return this.newSong(id, lang, intent);
      case "metric_report": {
        const name = intent.name!;
        const value = intent.value!;
        if (name === "song_plays") this.applyPlays(value, id);
        else
          saveMetric(
            this.d.db,
            name,
            value,
            this.isTest(id) ? "test" : "carlos",
            laParts(this.d.now()).dateKey
          );
        await this.send(
          id,
          C.savedMetric(fmtN(value), METRIC_LABEL[lang][name]),
          { lang, allowIg: name === "instagram_followers" }
        );
        return;
      }
      case "site_change":
        return this.queueSite(id, intent.request ?? text, lang, fileIds);
      case "ask_to_post":
        this.d.db.run(
          `INSERT INTO pending_confirmation (chat_id, kind, payload, ts) VALUES (?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET kind = excluded.kind, payload = excluded.payload, ts = excluded.ts`,
          id,
          "caption_ctx",
          JSON.stringify({ text }),
          this.d.now()
        );
        await this.send(id, C.postingIsYours, {
          lang,
          rows: [[btn(C.yes, "cap:y"), btn(C.no, "cap:n")]]
        });
        return;
      default: {
        if (
          !ig &&
          /\b(instagram|insta|stor(y|ies)|reels?|historias?)\b/i.test(text)
        ) {
          await this.send(id, C.ownedByHim, { lang });
          return;
        }
        let reply = "";
        try {
          reply = await aiText(
            this.d.ai,
            [
              { role: "system", content: botSystemPrompt(ig, lang) },
              ...recentHistory(this.d.db, id, 8).map((h) => ({
                role: h.role,
                content: h.text
              }))
            ],
            160
          );
        } catch (e) {
          this.err("chat", e);
        }
        await this.send(id, reply || C.didntCatch, { lang });
      }
    }
  }

  // ---- features ---------------------------------------------------------------

  private numbersData(): NumbersData {
    const { db } = this.d;
    const one = (name: string) => {
      const cur = currentMetric(db, name, laParts(this.d.now()).dateKey);
      const base = baselineOf(db, name) ?? cur?.value ?? 0;
      return { v: cur?.value ?? base, d: (cur?.value ?? base) - base };
    };
    const rel = db.all<{
      title: string;
      last_plays: number;
      last_plays_days: number;
    }>(
      `SELECT title, last_plays, last_plays_days FROM releases WHERE last_plays IS NOT NULL AND test = 0 ORDER BY release_date DESC LIMIT 1`
    )[0];
    const todayKey = laParts(this.d.now()).dateKey;
    const ml = currentMetric(db, "spotify_monthly_listeners", todayKey);
    const listeners =
      ml && ml.as_of >= addDaysKey(todayKey, -LISTENERS_FRESH_DAYS)
        ? ml.value
        : null;
    return {
      listeners,
      spotify: one("spotify_followers"),
      instagram: one("instagram_followers"),
      tiktok: one("tiktok_followers"),
      song: rel
        ? { label: rel.title, plays: rel.last_plays, days: rel.last_plays_days }
        : null
    };
  }

  async sendNumbers(id: string, lang: Lang) {
    const C = this.copy(lang);
    await this.send(id, C.numbersFull(this.numbersData()), {
      lang,
      maxLines: 4,
      allowIg: true
    });
  }

  private async makeIdea(lang: Lang, song: string, id?: string): Promise<Idea> {
    const ig = this.d.cfg.instagramLane;
    const C = this.copy(lang);
    const ck = id === undefined ? "idea_counter" : this.dk(id, "idea_counter");
    const counter = Number(getDecision(this.d.db, ck) ?? "0");
    setDecision(this.d.db, ck, String(counter + 1));
    const fallback = C.ideaFallbacks[counter % C.ideaFallbacks.length];
    try {
      const o = await aiJson(
        this.d.ai,
        MODELS.text,
        [
          {
            role: "system",
            content: `You write ONE idea for a short video the musician Carlos (Cbarrgs) can film in two minutes${
              ig ? " for his Story" : " for TikTok or YouTube Shorts"
            }. Use the song "${song}". Give: film (what to film, one short sentence), ${
              this.bilingual
                ? "screen_es and screen_en (words on screen, max 8 words), caption_es and caption_en (max 80 chars)"
                : "screen_en (words on screen, English, max 8 words), caption_en (English, max 80 chars)"
            }. Never mention posting tools, analytics jargon or other apps.\nExample: ${
              this.bilingual
                ? '{"film":"Film the chorus in the car","screen_es":"Cántala","screen_en":"Sing it","caption_es":"En el carro","caption_en":"In the car"}'
                : '{"film":"Film the chorus in the car","screen_en":"Sing it","caption_en":"In the car"}'
            }\nReply with ONE JSON object only.`
          },
          { role: "user", content: `Idea number ${counter + 1}.` }
        ],
        IdeaSchema,
        300
      );
      const idea: Idea = {
        ...o,
        screen_es: o.screen_es ?? undefined,
        caption_es: o.caption_es ?? undefined,
        song
      };
      const text = C.formatIdea(idea);
      if (violates(text, this.guardOpts(lang)))
        return { ...fallback, song: fallback.song };
      return idea;
    } catch (e) {
      this.err("idea", e);
      return fallback;
    }
  }

  private guardOpts(lang: Lang) {
    return { lang, instagramLane: this.d.cfg.instagramLane };
  }

  async sendIdea(id: string, lang: Lang, song?: string) {
    const C = this.copy(lang);
    const k = Number(
      getDecision(this.d.db, this.dk(id, "idea_counter")) ?? "0"
    );
    const pick = song ?? KNOWN_SONGS[k % KNOWN_SONGS.length];
    const idea = await this.makeIdea(lang, pick, id);
    await this.send(id, C.formatIdea(idea), {
      lang,
      rows: [[btn(C.anotherOne, "idea")]]
    });
  }

  private async askPlatform(id: string, lang: Lang) {
    const C = this.copy(lang);
    await this.send(id, C.askPlatform, {
      lang,
      rows: [
        C.platformOrder.map((p) => btn(C.platformLabels[p] ?? p, `pl:${p}`))
      ]
    });
  }

  private async logPosts(id: string, lang: Lang, picked: Platform[]) {
    const C = this.copy(lang);
    const ig = this.d.cfg.instagramLane;
    let list: ("instagram" | "tiktok" | "youtube")[] = picked.includes("all")
      ? ig
        ? ["instagram", "tiktok", "youtube"]
        : ["tiktok", "youtube"]
      : (picked as ("instagram" | "tiktok" | "youtube")[]);
    // Instagram is read-only while the lane is off: never logged, never discussed.
    if (!ig) list = list.filter((p) => p !== "instagram");
    if (!list.length) {
      await this.send(id, C.ownedByHim, { lang });
      return;
    }
    const ts = new Date(this.d.now()).toISOString();
    const test = this.isTest(id);
    for (const p of list)
      this.d.db.run(
        `INSERT INTO posts (platform, ts, test) VALUES (?,?,?)`,
        p,
        ts,
        test ? 1 : 0
      );
    this.log("posted", list.join(","), id);
    const count = postsThisWeek(this.d.db, weekStartUtc(this.d.now()), test);
    await this.send(id, C.nice(count), { lang });
  }

  private async sendGoal(id: string, lang: Lang) {
    const C = this.copy(lang);
    const g = (name: string) =>
      this.d.db.all<{ target: number }>(
        `SELECT target FROM goals WHERE name = ?`,
        name
      )[0]?.target ?? 0;
    const parts = [
      `Spotify ${fmtN(g("spotify_followers"))}`,
      `TikTok ${fmtN(g("tiktok_followers"))}`,
      `YouTube ${fmtN(g("youtube_subs"))}`
    ];
    await this.send(id, C.goal(parts.join(" · ")), { lang });
  }

  private async newSong(id: string, lang: Lang, i: Intent) {
    const { db } = this.d;
    const C = this.copy(lang);
    const nowKey = laParts(this.d.now()).dateKey;
    let date: string | null = null;
    if (i.date && /^\d{4}-\d{2}-\d{2}$/.test(i.date)) date = i.date;
    const wdIdx = i.weekday ? weekdayFromName(i.weekday) : null;
    if (!date && wdIdx !== null) date = nextWeekdayKey(this.d.now(), wdIdx);
    const title = (i.title ?? "").trim();
    const test = this.isTest(id) ? 1 : 0;
    // Naming the unnamed newest single instead of creating a duplicate.
    if (title && !date) {
      const un = db.all<{ id: number }>(
        `SELECT id FROM releases WHERE title = '' AND test = ? AND release_date >= ? ORDER BY release_date DESC LIMIT 1`,
        test,
        addDaysKey(nowKey, -14)
      )[0];
      if (un) {
        db.run(`UPDATE releases SET title = ? WHERE id = ?`, title, un.id);
        await this.send(id, C.saved, { lang });
        return;
      }
    }
    const rdate = date ?? nowKey;
    const wd = weekdayOfKey(rdate);
    db.run(
      `INSERT INTO releases (title, release_date, weekday, test) VALUES (?,?,?,?)`,
      title,
      rdate,
      EN_DAYS[wd],
      test
    );
    const rid = db.all<{ id: number }>(`SELECT MAX(id) AS id FROM releases`)[0]
      .id;
    this.log("new_song", `${title || "(untitled)"} ${rdate}`, id);
    const when = date ? (lang === "es" ? ES_DAYS[wd] : EN_DAYS[wd]) : "";
    await this.send(id, C.newSong(when), {
      lang,
      rows: this.checklistRows(lang, rid, [0, 0, 0])
    });
    if (wd !== 5) {
      db.run(`UPDATE releases SET tip_sent = 1 WHERE id = ?`, rid);
      await this.send(id, C.tipAsk, {
        lang,
        rows: [[btn(C.yes, `tip:y:${rid}`), btn(C.no, `tip:n:${rid}`)]]
      });
    }
  }

  private checklistRows(
    lang: Lang,
    rid: number,
    st: number[]
  ): InlineButton[][] {
    const C = this.copy(lang);
    return C.checklist.map((label, i) => [
      btn(`${st[i] ? "✅" : "⬜"} ${label}`, `ck:${rid}:${i}`)
    ]);
  }

  private applyPlays(value: number, id: string) {
    const { db } = this.d;
    const test = this.isTest(id) ? 1 : 0;
    const raw = getDecision(db, this.dk(id, "awaiting_plays"));
    const todayKey = laParts(this.d.now()).dateKey;
    if (raw) {
      const { id: rid, which } = JSON.parse(raw) as {
        id: number;
        which: 7 | 28;
      };
      const col = which === 7 ? "day7_plays" : "day28_plays";
      db.run(
        `UPDATE releases SET ${col} = ?, last_plays = ?, last_plays_days = ? WHERE id = ?`,
        value,
        value,
        which,
        rid
      );
      db.run(
        `DELETE FROM decisions WHERE key = ?`,
        this.dk(id, "awaiting_plays")
      );
      return;
    }
    const r = db.all<{ id: number; release_date: string }>(
      `SELECT id, release_date FROM releases WHERE test = ? ORDER BY release_date DESC LIMIT 1`,
      test
    )[0];
    if (!r) return;
    const days = Math.max(
      1,
      Math.round(
        (Date.parse(todayKey) - Date.parse(r.release_date)) / 86_400_000
      )
    );
    db.run(
      `UPDATE releases SET last_plays = ?, last_plays_days = ? WHERE id = ?`,
      value,
      days,
      r.id
    );
  }

  // ---- media -----------------------------------------------------------------

  private async onMedia(id: string, msg: TgMessage, lang: Lang) {
    const C = this.copy(lang);
    const ig = this.d.cfg.instagramLane;
    const isVideo = !!(msg.video || msg.video_note || msg.animation);
    const v = msg.video ?? msg.video_note ?? msg.animation;
    const fileId = isVideo
      ? (v?.thumbnail ?? (msg.video?.thumb as TgFile | undefined))?.file_id
      : msg.photo?.[msg.photo.length - 1]?.file_id;
    const song =
      KNOWN_SONGS[Math.floor(this.d.now() / 86_400_000) % KNOWN_SONGS.length];
    let cap = { es: "", en: "", song };
    if (fileId) {
      const bytes = await this.tg.download(fileId);
      const r = await aiJson(
        this.d.ai,
        MODELS.vision,
        visionMessages(bytes, isVideo),
        MediaSchema,
        300
      );
      if (
        !isVideo &&
        r.kind === "stats" &&
        r.metric &&
        typeof r.value === "number"
      ) {
        this.d.db.run(
          `INSERT INTO pending_confirmation (chat_id, kind, payload, ts) VALUES (?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET kind = excluded.kind, payload = excluded.payload, ts = excluded.ts`,
          id,
          "metric",
          JSON.stringify({ name: r.metric, value: r.value }),
          this.d.now()
        );
        await this.send(
          id,
          C.readback(fmtN(r.value), METRIC_LABEL[lang][r.metric]),
          {
            lang,
            allowIg: r.metric === "instagram_followers",
            rows: [[btn(C.yes, "cf:y"), btn(C.no, "cf:n")]]
          }
        );
        return;
      }
      const s = KNOWN_SONGS.find(
        (k) => k.toLowerCase() === (r.song ?? r.best_song ?? "").toLowerCase()
      );
      cap = { es: r.caption_es ?? "", en: r.caption_en ?? "", song: s ?? song };
    }
    if (
      (this.bilingual && !cap.es) ||
      !cap.en ||
      violates(`${cap.es} ${cap.en}`, this.guardOpts(lang))
    ) {
      cap = await this.captionFor(msg.caption ?? "clip", song, ig);
    }
    this.log("media", isVideo ? "video" : "photo", id);
    await this.send(id, C.formatMedia(cap), { lang });
  }

  private async captionFor(context: string, song: string, ig: boolean) {
    try {
      const o = await aiJson(
        this.d.ai,
        MODELS.text,
        [
          {
            role: "system",
            content: `Write a short caption (max 80 chars) for a musician's video${
              ig ? "" : " for TikTok or YouTube Shorts"
            }, ${
              this.bilingual
                ? 'once in Spanish (es) and once in English (en).\nExample: {"es":"Hola mundo","en":"Hello world"}'
                : 'in English (en).\nExample: {"en":"Hello world"}'
            }\nReply with ONE JSON object only.`
          },
          { role: "user", content: context }
        ],
        CaptionSchema,
        150
      );
      if (!violates(`${o.es} ${o.en}`, { lang: "en", instagramLane: ig }))
        return { ...o, es: o.es ?? "", song };
    } catch (e) {
      this.err("caption", e);
    }
    return {
      es: "Directo desde mi mundo 🎶",
      en: "Straight from my world 🎶",
      song
    };
  }

  // ---- callbacks ----------------------------------------------------------------

  private async onCallback(
    role: Role,
    id: string,
    cq: NonNullable<TgUpdate["callback_query"]>
  ) {
    await this.tg.answerCallback(cq.id);
    if (!this.asCarlos(role, id)) return;
    const { db } = this.d;
    const test = this.isTest(id);
    const lang = getChat(db, id).lang;
    const C = this.copy(lang);
    const data = cq.data ?? "";
    const [kind, a, b] = data.split(":");
    const msgId = cq.message?.message_id;
    const clear = async () => {
      if (msgId === undefined) return;
      try {
        await this.tg.editMarkup(id, msgId, { inline_keyboard: [] });
      } catch (_e) {
        // message may be too old to edit
      }
    };
    switch (kind) {
      case "pl":
        await clear();
        return this.logPosts(id, lang, [a as Platform]);
      case "idea":
        return this.sendIdea(id, lang);
      case "nt":
        updateChat(db, id, { mute_until: this.d.now() + 24 * 3600_000 });
        await clear();
        await this.send(id, C.mutedAck, { lang });
        return;
      case "wed":
        await clear();
        if (a === "y") return this.askPlatform(id, lang);
        await this.send(id, C.okAck, { lang });
        return;
      case "su": {
        await clear();
        setDecision(
          db,
          this.dk(id, a === "face" ? "face_ok" : "ms_ok"),
          b ?? ""
        );
        await this.send(id, C.thanks, { lang });
        return;
      }
      case "cf": {
        await clear();
        const row = db.all<{ payload: string }>(
          `SELECT payload FROM pending_confirmation WHERE chat_id = ? AND kind = 'metric'`,
          id
        )[0];
        db.run(`DELETE FROM pending_confirmation WHERE chat_id = ?`, id);
        if (a !== "y" || !row) {
          await this.send(id, C.notSaved, { lang });
          return;
        }
        const { name, value } = JSON.parse(row.payload) as {
          name: string;
          value: number;
        };
        if (name === "song_plays") this.applyPlays(value, id);
        else
          saveMetric(
            db,
            name,
            value,
            test ? "test" : "carlos",
            laParts(this.d.now()).dateKey
          );
        await this.send(id, C.saved, { lang });
        return;
      }
      case "ck": {
        const rid = Number(a);
        const idx = Number(b);
        const r = db.all<{ checklist: string }>(
          `SELECT checklist FROM releases WHERE id = ? AND test = ?`,
          rid,
          test ? 1 : 0
        )[0];
        if (!r || msgId === undefined) return;
        const st = JSON.parse(r.checklist) as number[];
        st[idx] = st[idx] ? 0 : 1;
        db.run(
          `UPDATE releases SET checklist = ? WHERE id = ? AND test = ?`,
          JSON.stringify(st),
          rid,
          test ? 1 : 0
        );
        await this.tg.editMarkup(
          id,
          msgId,
          inline(this.checklistRows(lang, rid, st))
        );
        return;
      }
      case "tip":
        await clear();
        if (a === "y") setDecision(db, this.dk(id, `tip_friday:${b}`), "yes");
        await this.send(id, a === "y" ? C.tipYes : C.tipNo, { lang });
        return;
      case "cap": {
        await clear();
        if (a !== "y") {
          await this.send(id, C.okAck, { lang });
          return;
        }
        const row = db.all<{ payload: string }>(
          `SELECT payload FROM pending_confirmation WHERE chat_id = ? AND kind = 'caption_ctx'`,
          id
        )[0];
        const ctx = row
          ? (JSON.parse(row.payload) as { text: string }).text
          : "my new video";
        const cap = await this.captionFor(
          ctx,
          KNOWN_SONGS[0],
          this.d.cfg.instagramLane
        );
        await this.send(id, C.formatMedia(cap), { lang });
        return;
      }
      default:
        return;
    }
  }

  // ---- website-change queue -------------------------------------------------------

  async queueSite(id: string, text: string, lang: Lang, fileIds: string[]) {
    if (this.isTest(id)) {
      // Test mode: show Carlos's reply but never reach the website helper.
      this.log("site_request", text.slice(0, 80), id);
      await this.send(id, this.copy(lang).siteQueued, { lang });
      return;
    }
    this.d.db.run(
      `INSERT INTO site_requests (chat_id, text, lang, file_ids, status, ts) VALUES (?,?,?,?,?,?)`,
      id,
      text.slice(0, 2000),
      lang,
      JSON.stringify(fileIds),
      "queued",
      this.d.now()
    );
    this.log("site_request", text.slice(0, 80));
    await this.send(id, this.copy(lang).siteQueued, { lang });
  }

  relayNext() {
    const { db } = this.d;
    const r = db.all<{
      id: number;
      text: string;
      lang: string;
      file_ids: string;
    }>(
      `SELECT id, text, lang, file_ids FROM site_requests WHERE status = 'queued' ORDER BY id ASC LIMIT 1`
    )[0];
    if (!r) return null;
    db.run(`UPDATE site_requests SET status = 'working' WHERE id = ?`, r.id);
    return {
      id: r.id,
      text: r.text,
      lang: r.lang,
      file_ids: JSON.parse(r.file_ids) as string[]
    };
  }

  async relayReply(body: { id: number; text: string; done: boolean }) {
    const { db } = this.d;
    const r = db.all<{ chat_id: string; lang: Lang; status: string }>(
      `SELECT chat_id, lang, status FROM site_requests WHERE id = ?`,
      body.id
    )[0];
    if (!r) return { status: 404 as const };
    if (r.status === "done") return { status: 409 as const };
    // Site replies may run to 6 lines and may name the website's own pages.
    await this.send(r.chat_id, body.text, {
      lang: r.lang,
      maxLines: 6,
      allowIg: true
    });
    db.run(
      `UPDATE site_requests SET status = ?, reply = ? WHERE id = ?`,
      body.done ? "done" : "working",
      body.text.slice(0, 1000),
      body.id
    );
    return { status: 200 as const };
  }

  // ---- Joe-only --------------------------------------------------------------------

  private async onJoe(
    id: string,
    msg: TgMessage,
    text: string,
    lang: Lang,
    voiceId?: string
  ) {
    const cmd = (joeAsk(text) ?? text).match(/^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/);
    if (cmd) {
      const name = cmd[1].toLowerCase();
      if (name === "try") return this.setTryMode(id, cmd[2].trim());
      if (name === "status") return this.sendRaw(id, this.statusText());
      if (name === "log") return this.sendRaw(id, this.logText());
      if (name === "say") {
        const carlos = this.d.cfg.carlosChatId;
        if (!carlos || !cmd[2].trim())
          return this.sendRaw(id, "Usage: /say <text>");
        const cl = getChat(this.d.db, carlos).lang;
        const sent = await this.send(carlos, cmd[2], { lang: cl });
        return this.sendRaw(id, `Sent to Carlos:\n${sent}`);
      }
      return this.sendRaw(id, "Commands: /status /log /say <text> /try");
    }
    const hasMedia = !!(msg.photo?.length || msg.video);
    if (!text) {
      if (!hasMedia) return;
      return this.sendRaw(id, "Commands: /status /log /say <text> /try");
    }
    const intent = await classifyIntent(this.d.ai, text, this.today());
    if (intent?.intent === "site_change")
      return this.queueSite(id, intent.request ?? text, lang, [
        ...(voiceId ? [voiceId] : []),
        ...mediaIds(msg)
      ]);
    // A plain question about his numbers gets the same answer as /status.
    if (intent?.intent === "numbers")
      return this.sendRaw(id, this.statusText());
    return this.sendRaw(
      id,
      "Commands: /status /log /say <text>. Or tell me a website change."
    );
  }

  private async setTryMode(id: string, arg: string) {
    if (/^off$/i.test(arg)) {
      setDecision(this.d.db, "try_mode", "0");
      await this.tg.sendMessage(id, "Test mode off.", {
        remove_keyboard: true
      });
      return;
    }
    if (arg) return this.sendRaw(id, "Usage: /try or /try off");
    setDecision(this.d.db, "try_mode", "1");
    await this.tg.sendMessage(
      id,
      "Test mode on. You're seeing what Carlos sees. Send /try off to stop.",
      KEYBOARD
    );
  }

  private sendRaw(id: string, text: string) {
    return this.send(id, text, { lang: "en", raw: true }).then(() => undefined);
  }

  statusText(): string {
    const { db, cfg } = this.d;
    const goals = db.all<{
      name: string;
      baseline: number;
      target: number;
      baseline_date: string;
      target_date: string;
    }>(`SELECT * FROM goals ORDER BY name`);
    const label: Record<string, string> = {
      spotify_followers: "Spotify followers",
      instagram_followers: cfg.instagramLane
        ? "Instagram followers"
        : "Instagram followers (read-only)",
      tiktok_followers: "TikTok followers",
      youtube_subs: "YouTube subs"
    };
    const lines = goals.map((g) => {
      const cur = currentMetric(db, g.name, laParts(this.d.now()).dateKey);
      const v = cur?.value ?? g.baseline;
      const pct =
        g.target === g.baseline
          ? 0
          : Math.round(((v - g.baseline) / (g.target - g.baseline)) * 100);
      return `${label[g.name] ?? g.name}: base ${fmtN(g.baseline)} -> now ${fmtN(v)} / target ${fmtN(g.target)} (${pct}%)`;
    });
    const ml = currentMetric(
      db,
      "spotify_monthly_listeners",
      laParts(this.d.now()).dateKey
    );
    if (ml)
      lines.push(`Spotify monthly listeners: ${fmtN(ml.value)} (${ml.as_of})`);
    const rels = db.all<{
      title: string;
      weekday: string | null;
      pitched: number;
      day7_plays: number | null;
      day28_plays: number | null;
      release_date: string;
    }>(`SELECT * FROM releases WHERE test = 0 ORDER BY release_date DESC`);
    lines.push("", "Singles: title | weekday | pitched | day7 | day28");
    for (const r of rels)
      lines.push(
        `${r.title || "(title unknown)"} ${r.release_date} | ${r.weekday ?? "-"} | ${r.pitched ? "yes" : "no"} | ${r.day7_plays ?? "-"} | ${r.day28_plays ?? "-"}`
      );
    const first = goals[0];
    if (first)
      lines.push(
        "",
        `Baseline ${first.baseline_date} -> target ${first.target_date}`
      );
    return lines.join("\n");
  }

  logText(): string {
    const { db } = this.d;
    const t = (ms: number) =>
      new Date(ms).toISOString().slice(5, 16).replace("T", " ");
    const act = db
      .all<{ ts: number; kind: string; detail: string }>(
        `SELECT ts, kind, detail FROM activity ORDER BY id DESC LIMIT 15`
      )
      .map((a) => `${t(a.ts)} ${a.kind} ${a.detail}`);
    const errs = db
      .all<{ ts: number; place: string; message: string }>(
        `SELECT ts, place, message FROM bot_errors ORDER BY id DESC LIMIT 8`
      )
      .map((e) => `${t(e.ts)} ERR ${e.place}: ${e.message}`);
    const carlos = this.d.cfg.carlosChatId;
    const c = carlos ? getChat(db, carlos) : null;
    const state = c
      ? `Carlos: intro ${c.intro_sent ? "sent" : "not sent"}, last daily ${c.last_daily_sent || "-"}, last seen ${c.last_seen ? t(c.last_seen) : "never"}, muted until ${c.mute_until > this.d.now() ? t(c.mute_until) : "-"}`
      : "Carlos: chat not configured";
    return [
      state,
      "",
      "Recent activity:",
      ...(act.length ? act : ["(none)"]),
      "",
      "Errors:",
      ...(errs.length ? errs : ["(none)"])
    ].join("\n");
  }

  // ---- timed work ----------------------------------------------------------------

  private async sendIntro(id: string, lang: Lang) {
    const C = this.copy(lang);
    const now = this.d.now();
    const dateKey = laParts(now).dateKey;
    updateChat(this.d.db, id, {
      intro_sent: 1,
      intro_date: dateKey,
      last_daily_sent: dateKey,
      last_seen: now
    });
    await this.send(id, C.intro, { lang });
  }

  /** Called by the DO alarm (and the cron safety net). Idempotent per LA date. */
  async tick(): Promise<void> {
    const { db, cfg } = this.d;
    const now = this.d.now();
    const p = laParts(now);
    if (p.h >= 10 && getDecision(db, "scrape_date") !== p.dateKey) {
      setDecision(db, "scrape_date", p.dateKey);
      await this.scrapeDaily(p.dateKey);
    }
    const carlos = cfg.carlosChatId;
    if (!carlos) return;
    const st = getChat(db, carlos);
    try {
      if (!st.intro_sent) {
        if (!isQuietHours(now)) await this.sendIntro(carlos, "en");
      } else if (dailyDue(now, st)) {
        // Mark first: at most one unsolicited message per LA date.
        updateChat(db, carlos, { last_daily_sent: p.dateKey });
        await this.sendDaily(carlos, "en", now);
      }
    } catch (e) {
      this.err("tick.daily", e);
    }
    try {
      await this.joeTick(now, st.last_seen, st.intro_sent === 1);
    } catch (e) {
      this.err("tick.joe", e);
    }
  }

  private async joeTick(now: number, lastSeen: number, introSent: boolean) {
    const { db, cfg } = this.d;
    const joe = cfg.joeChatId;
    const carlos = cfg.carlosChatId;
    if (!joe || !carlos || !introSent) return;
    const st = getChat(db, carlos);
    if (
      lastSeen &&
      now - lastSeen > LAPSE_DAYS * 86_400_000 &&
      st.lapse_alerted !== lastSeen
    ) {
      updateChat(db, carlos, { lapse_alerted: lastSeen });
      await this.sendRaw(
        joe,
        `Heads up: Carlos hasn't written or tapped in ${LAPSE_DAYS}+ days.`
      );
    }
    const p = laParts(now);
    if (
      p.weekday === 5 &&
      p.h >= 11 &&
      !isQuietHours(now) &&
      getDecision(db, "joe_summary") !== p.dateKey
    ) {
      setDecision(db, "joe_summary", p.dateKey);
      const wk = postsThisWeek(db, weekStartUtc(now));
      await this.sendRaw(
        joe,
        `Friday summary (posts this week: ${wk})\n\n${this.statusText()}`
      );
    }
  }

  private async sendDaily(id: string, lang: Lang, now: number) {
    const { db } = this.d;
    const C = this.copy(lang);
    const p = laParts(now);
    const rendered = await pickAndRenderDaily({
      db,
      chatId: id,
      C,
      lang,
      p,
      postsThisWeek: postsThisWeek(db, weekStartUtc(now)),
      numbersCompact: () => C.numbersCompact(this.numbersData()),
      idea: async () => {
        const k = Number(getDecision(db, "idea_counter") ?? "0");
        const week = Math.floor(now / (7 * 86_400_000));
        const idea = await this.makeIdea(
          lang,
          KNOWN_SONGS[(week + k) % KNOWN_SONGS.length]
        );
        return C.formatIdea(idea);
      }
    });
    const rows = [...rendered.rows, [btn(C.notToday, "nt")]];
    await this.send(id, rendered.text, {
      lang,
      rows,
      allowIg: rendered.allowIg
    });
    this.log("daily", rendered.kind);
  }

  // ---- public reads (no login, no keys) --------------------------------------------------

  private async fetchHtml(url: string): Promise<string | null> {
    try {
      const res = await this.d.fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; cbarrgs-helper)" }
      });
      if (!res.ok) return null;
      return new TextDecoder().decode(await readCapped(res));
    } catch (_e) {
      return null;
    }
  }

  async scrapeDaily(dateKey: string) {
    const { db, cfg } = this.d;
    const jobs: [string, string | undefined, (h: string) => number | null][] = [
      ["spotify_monthly_listeners", SPOTIFY_ARTIST_URL, parseSpotifyListeners],
      [
        "instagram_followers",
        `https://www.instagram.com/${INSTAGRAM_HANDLE}/`,
        parseInstagramFollowers
      ],
      ["youtube_subs", cfg.youtubeChannelUrl, parseYoutubeSubs]
    ];
    for (const [name, url, parse] of jobs) {
      if (!url) continue;
      const html = await this.fetchHtml(url); // network failure: silent, keep last value
      if (html === null) continue;
      const v = parse(html);
      if (v === null) {
        this.err(`scrape.${name}`, new Error("could not parse public page"));
        continue;
      }
      saveMetric(db, name, v, "scrape", dateKey);
    }
  }
}

/**
 * Short plain-English asks from Joe mapped to his commands. Anything that
 * sounds like an edit request, or is long, stays a website change.
 */
export function joeAsk(text: string): string | null {
  // Whole-phrase matches only: a site request like "try a darker blue" or
  // "log in page is broken" must never be swallowed as a command.
  const t = text
    .trim()
    .toLowerCase()
    .replace(/[?!.]+$/, "")
    .replace(/^(please|pls|hey)\s+/, "")
    .replace(/\s+(please|pls)$/, "")
    .trim();
  if (!t || t.startsWith("/") || t.length > 40) return null;
  if (
    /^(stop|end|exit|turn off|leave)( the)? (try|test)( mode)?$/.test(t) ||
    /^(try|test)( mode)? (off|stop)$/.test(t)
  )
    return "/try off";
  if (/^((turn on|start|enter)( the)? )?(try|test)( mode)?( on)?$/.test(t))
    return "/try";
  if (
    /^(what('?s| is) |show( me)? |give me )?(the )?(status|scorecard)$/.test(t)
  )
    return "/status";
  if (/^(show( me)? )?(the )?(log|logs|activity)$/.test(t)) return "/log";
  return null;
}

function mediaIds(msg: TgMessage): string[] {
  const out: string[] = [];
  if (msg.photo?.length) out.push(msg.photo[msg.photo.length - 1].file_id);
  if (msg.video) out.push(msg.video.file_id);
  return out;
}

export { dueCheckFor };
