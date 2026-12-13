import initSqlJs from "sql.js";
import { Bot, type BotCfg, type TgUpdate } from "../src/telegram/bot";
import type { AiLike } from "../src/telegram/ai";
import { initDb, type Db, type SqlValue } from "../src/telegram/db";

export const CARLOS = "1001";
export const JOE = "1002";
// Monday 2026-12-14 12:00 PST
export const MON_NOON = Date.UTC(2026, 11, 14, 20, 0, 0);

export async function makeDb(): Promise<Db> {
  const SQL = await initSqlJs();
  const d = new SQL.Database();
  const db: Db = {
    all<T>(q: string, ...p: SqlValue[]) {
      const st = d.prepare(q);
      st.bind(p);
      const rows: unknown[] = [];
      while (st.step()) rows.push(st.getAsObject());
      st.free();
      return rows as T[];
    },
    run(q: string, ...p: SqlValue[]) {
      d.run(q, p);
    }
  };
  initDb(db);
  return db;
}

export type Sent = {
  method: string;
  body: Record<string, unknown>;
};

export type Scenario = {
  intent?: Record<string, unknown> | "bad";
  vision?: Record<string, unknown>;
  transcript?: { text: string; language?: string };
  /** What whisper returns when re-run with language forced to "es". */
  transcriptEs?: { text: string; language?: string };
  fileSize?: number;
  fileContentLength?: string;
  scrapeContentLength?: string;
  chat?: string;
  idea?: Record<string, unknown>;
  caption?: Record<string, unknown>;
  scrape?: Record<string, string>;
};

export async function makeBot(
  o: {
    lane?: boolean;
    bilingual?: boolean;
    now?: number;
    sc?: Scenario;
  } = {}
) {
  const db = await makeDb();
  const sent: Sent[] = [];
  const aiCalls: { model: string; input: unknown }[] = [];
  const sc: Scenario = o.sc ?? {};
  let now = o.now ?? MON_NOON;
  const ai: AiLike = {
    async run(model, input) {
      aiCalls.push({ model, input });
      const msgs = (input as { messages?: { content: unknown }[] }).messages;
      const sys = String(msgs?.[0]?.content ?? "");
      if (model.includes("whisper")) {
        const forced = (input as { language?: string }).language === "es";
        if (forced && sc.transcriptEs)
          return {
            text: sc.transcriptEs.text,
            transcription_info: { language: sc.transcriptEs.language }
          };
        return {
          text: sc.transcript?.text ?? "",
          transcription_info: { language: sc.transcript?.language }
        };
      }
      if (model.includes("scout")) return { response: sc.vision ?? {} };
      if (sys.includes("classify one message")) {
        if (sc.intent === "bad") return { response: "not json" };
        return { response: sc.intent ?? { intent: "chat", lang: "en" } };
      }
      if (sys.includes("ONE idea"))
        return {
          response: sc.idea ?? {
            film: "Film the chorus in the car",
            screen_es: "Cántala",
            screen_en: "Sing it",
            caption_es: "En el carro",
            caption_en: "In the car"
          }
        };
      if (sys.includes("short caption"))
        return { response: sc.caption ?? { es: "Hola", en: "Hello" } };
      return { response: sc.chat ?? "Hey, good to hear from you." };
    }
  };
  const doFetch = async (url: string, init?: RequestInit) => {
    const m = url.match(/api\.telegram\.org\/bot[^/]+\/(\w+)/);
    if (m) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      sent.push({ method: m[1], body });
      if (m[1] === "getFile")
        return Response.json({
          ok: true,
          result: { file_path: "f/x.bin", file_size: sc.fileSize }
        });
      return Response.json({ ok: true, result: { message_id: 1 } });
    }
    if (url.includes("api.telegram.org/file/"))
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: sc.fileContentLength
          ? { "content-length": sc.fileContentLength }
          : {}
      });
    const hit = Object.entries(sc.scrape ?? {}).find(([k]) => url.includes(k));
    if (hit)
      return new Response(hit[1], {
        headers: sc.scrapeContentLength
          ? { "content-length": sc.scrapeContentLength }
          : {}
      });
    return new Response("nope", { status: 404 });
  };
  const cfg: BotCfg = {
    token: "TEST_TOKEN",
    carlosChatId: CARLOS,
    joeChatId: JOE,
    instagramLane: o.lane ?? false,
    bilingual: o.bilingual
  };
  const bot = new Bot({ db, cfg, ai, fetch: doFetch, now: () => now });
  let uid = 1;
  return {
    bot,
    db,
    sent,
    aiCalls,
    setNow: (t: number) => {
      now = t;
    },
    msgs: (chat = CARLOS) =>
      sent
        .filter(
          (s) => s.method === "sendMessage" && String(s.body.chat_id) === chat
        )
        .map((s) => String(s.body.text)),
    sendsTo: (chat = CARLOS) =>
      sent.filter(
        (s) => s.method === "sendMessage" && String(s.body.chat_id) === chat
      ),
    text: (t: string, chat = CARLOS) =>
      bot.handleUpdate({
        update_id: uid++,
        message: { message_id: uid, chat: { id: Number(chat) }, text: t }
      } satisfies TgUpdate),
    msg: (m: Record<string, unknown>, chat = CARLOS) =>
      bot.handleUpdate({
        update_id: uid++,
        message: { message_id: uid, chat: { id: Number(chat) }, ...m }
      } as TgUpdate),
    tap: (data: string, chat = CARLOS) =>
      bot.handleUpdate({
        update_id: uid++,
        callback_query: {
          id: `cb${uid}`,
          data,
          message: { message_id: 5, chat: { id: Number(chat) } }
        }
      })
  };
}

export function lastButtons(sent: Sent[]): string[] {
  const m = [...sent].reverse().find((s) => s.method === "sendMessage");
  const rm = m?.body.reply_markup as
    | { inline_keyboard?: { text: string; callback_data: string }[][] }
    | undefined;
  return (rm?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
}
