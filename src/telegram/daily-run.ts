import type { Lang } from "./config";
import type { Copy } from "./copy";
import { findDueCheck, pickDaily, type ReleaseLite } from "./daily";
import { getChat, setDecision, type Db } from "./db";
import type { LaParts } from "./time";
import type { InlineButton } from "./tg";

const btn = (text: string, data: string): InlineButton => ({
  text,
  callback_data: data
});

export function dueCheckFor(db: Db, dateKey: string) {
  const releases = db.all<ReleaseLite>(
    `SELECT id, title, release_date, day7_plays, day28_plays FROM releases WHERE test = 0 ORDER BY release_date DESC`
  );
  const asked = new Set(
    db
      .all<{ key: string }>(
        `SELECT key FROM decisions WHERE key LIKE 'asked:%'`
      )
      .map((r) => r.key.slice(6))
  );
  return findDueCheck(releases, asked, dateKey);
}

export type Rendered = {
  kind: string;
  text: string;
  rows: InlineButton[][];
  allowIg: boolean;
};

export async function pickAndRenderDaily(a: {
  db: Db;
  chatId: string;
  C: Copy;
  lang: Lang;
  p: LaParts;
  postsThisWeek: number;
  numbersCompact: () => string;
  idea: () => Promise<string>;
}): Promise<Rendered> {
  const { db, C, p } = a;
  const st = getChat(db, a.chatId);
  const dayOfYear = Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 86_400_000);
  const choice = pickDaily({
    dateKey: p.dateKey,
    weekday: p.weekday,
    postsThisWeek: a.postsThisWeek,
    check: dueCheckFor(db, p.dateKey),
    setupStep: st.setup_step,
    introDate: st.intro_date,
    dayOfYear
  });
  switch (choice.kind) {
    case "check": {
      const { id, which, title } = choice.check;
      setDecision(db, `asked:${id}:${which}`, p.dateKey);
      setDecision(db, "awaiting_plays", JSON.stringify({ id, which }));
      return {
        kind: "check",
        text: C.playsAsk(title),
        rows: [],
        allowIg: false
      };
    }
    case "setup": {
      const key = choice.step === 0 ? "face" : "ms";
      db.run(
        `UPDATE chat_state SET setup_step = ? WHERE chat_id = ?`,
        choice.step + 1,
        a.chatId
      );
      return {
        kind: "setup",
        text: choice.step === 0 ? C.setupFace : C.setupMs,
        rows: [
          [
            btn(C.yes, `su:${key}:y`),
            btn(C.no, `su:${key}:n`),
            btn(C.later, `su:${key}:l`)
          ]
        ],
        allowIg: false
      };
    }
    case "idea":
      return {
        kind: "idea",
        text: await a.idea(),
        rows: [[btn(C.anotherOne, "idea")]],
        allowIg: false
      };
    case "wed":
      return {
        kind: "wed",
        text: C.wedAsk,
        rows: [[btn(C.yes, "wed:y"), btn(C.notYet, "wed:n")]],
        allowIg: false
      };
    case "fri":
      return {
        kind: "fri",
        text: `${a.numbersCompact()}\n${C.fridayAsk}`,
        rows: [],
        allowIg: true
      };
    case "thumbs":
      return { kind: "thumbs", text: C.thumbs, rows: [], allowIg: false };
    default:
      return {
        kind: "tiny",
        text: C.tiny[choice.idx % C.tiny.length],
        rows: [],
        allowIg: false
      };
  }
}
