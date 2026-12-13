/**
 * Live Workers AI smoke test (NOT part of CI). Calls the real models over the
 * REST API through the same code paths the bot uses.
 *
 *   CF_ACCOUNT_ID=... CF_API_TOKEN=... npx tsx scripts/smoke-ai.ts [audio.ogg] [image.jpg ...]
 *
 * Audio files (.ogg/.oga/.mp3/.m4a/.wav) go through transcribe() + classifyIntent();
 * images (.jpg/.jpeg/.png) go through the vision prompt. Exit code 1 on any failure.
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import type { AiLike } from "../src/telegram/ai";
import { transcribe } from "../src/telegram/ai";
import { aiJson } from "../src/telegram/ai";
import { classifyIntent, type Intent } from "../src/telegram/intent";
import { MODELS } from "../src/telegram/config";
import { MediaSchema, visionMessages } from "../src/telegram/vision";

const acc = process.env.CF_ACCOUNT_ID;
const token = process.env.CF_API_TOKEN;
if (!acc || !token) {
  console.error("Set CF_ACCOUNT_ID and CF_API_TOKEN");
  process.exit(2);
}

const ai: AiLike = {
  async run(model, input) {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${model}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(input)
      }
    );
    const body = (await res.json()) as { success?: boolean; result?: unknown };
    if (!res.ok || body.success === false)
      throw new Error(`workers ai ${model}: HTTP ${res.status}`);
    return body.result;
  }
};

const today = { dateKey: "2026-12-14", weekdayName: "Monday" };
type Case = {
  text: string;
  intent: string;
  check?: (i: Intent) => boolean;
};
const CASES: Case[] = [
  {
    text: "ya subí un video a TikTok",
    intent: "posted",
    check: (i) => !!i.platforms?.includes("tiktok")
  },
  { text: "new song Wednesday", intent: "new_song" },
  { text: "can you post this for me?", intent: "ask_to_post" },
  {
    text: "tengo 2700 seguidores en tiktok",
    intent: "metric_report",
    check: (i) => i.name === "tiktok_followers" && i.value === 2700
  },
  { text: "cambia la foto del inicio de mi página web", intent: "site_change" },
  { text: "show me my numbers", intent: "numbers" },
  { text: "dame una idea para un video", intent: "idea" },
  { text: "hola como estas", intent: "chat" },
  { text: "cuál es la meta?", intent: "goal" },
  {
    text: "subí uno a youtube y tiktok",
    intent: "posted",
    check: (i) =>
      !!i.platforms?.includes("youtube") && !!i.platforms?.includes("tiktok")
  }
];

let fails = 0;
const row = (ok: boolean, name: string, got: string, ms: number) => {
  if (!ok) fails++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name.padEnd(46)} ${got.padEnd(50)} ${ms}ms`
  );
};

async function main() {
  console.log("== intents ==");
  for (const c of CASES) {
    const t0 = Date.now();
    const i = await classifyIntent(ai, c.text, today);
    const ok = !!i && i.intent === c.intent && (c.check ? c.check(i) : true);
    row(ok, c.text, i ? JSON.stringify(i) : "null", Date.now() - t0);
  }
  const files = process.argv.slice(2);
  for (const f of files) {
    const ext = extname(f).toLowerCase();
    const bytes = new Uint8Array(readFileSync(f));
    const t0 = Date.now();
    if ([".ogg", ".oga", ".mp3", ".m4a", ".wav"].includes(ext)) {
      const tr = await transcribe(ai, bytes);
      const i = await classifyIntent(ai, tr.text, today);
      console.log(`voice ${f}: "${tr.text}" lang=${tr.language}`);
      row(
        !!i &&
          i.intent === "posted" &&
          !!i.platforms?.includes("tiktok") &&
          tr.language === "es",
        `voice ${f}`,
        i ? JSON.stringify(i) : "null",
        Date.now() - t0
      );
    } else {
      const r = await aiJson(
        ai,
        MODELS.vision,
        visionMessages(bytes, false),
        MediaSchema,
        300
      );
      console.log(`image ${f}: ${JSON.stringify(r)}`);
      const stats = r.kind === "stats";
      const ok = stats
        ? !!r.metric && typeof r.value === "number"
        : !!(r.caption_es && r.caption_en);
      row(ok, `image ${f}`, JSON.stringify(r).slice(0, 50), Date.now() - t0);
    }
  }
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
