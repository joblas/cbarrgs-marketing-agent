import { z } from "zod";
import { aiJson, type AiLike } from "./ai";
import { MODELS } from "./config";
import { METRIC_NAMES } from "./db";

export const INTENTS = [
  "numbers",
  "idea",
  "posted",
  "new_song",
  "metric_report",
  "site_change",
  "ask_to_post",
  "goal",
  "chat"
] as const;

export const REPORT_NAMES = [...METRIC_NAMES, "song_plays"] as const;

export const IntentSchema = z.object({
  intent: z.enum(INTENTS),
  lang: z.enum(["es", "en"]),
  platforms: z.array(z.enum(["instagram", "tiktok", "youtube"])).nullish(),
  title: z.string().nullish(),
  date: z.string().nullish(),
  weekday: z.string().nullish(),
  name: z.enum(REPORT_NAMES).nullish(),
  value: z.number().nullish(),
  request: z.string().nullish()
});
export type Intent = z.infer<typeof IntentSchema>;

/** Semantic checks on top of the schema; null means "unusable". */
export function validateIntent(raw: unknown): Intent | null {
  const r = IntentSchema.safeParse(raw);
  if (!r.success) return null;
  const i = r.data;
  if (i.intent === "metric_report") {
    if (!i.name || typeof i.value !== "number" || !(i.value >= 0)) return null;
  }
  if (i.intent === "site_change" && !(i.request ?? "").trim()) return null;
  return i;
}

const SYSTEM = `You classify one message from a musician (Spanish or English) into JSON.
intent is one of:
numbers (wants to see his numbers), idea (wants a video idea), posted (says he posted a video; platforms = tiktok/youtube/instagram mentioned, empty if none named),
new_song (announces a new song; title/date/weekday if said), metric_report (tells a number: name + value, e.g. "I have 2700 followers on tiktok"),
site_change (asks to change something on his website; request = the ask in one sentence), ask_to_post (asks the bot to post something for him),
goal (asks what the goal is), chat (anything else).
lang is the language of the message (es or en).
Examples:
"ya subí un video a TikTok" -> {"intent":"posted","lang":"es","platforms":["tiktok"]}
"show me my numbers" -> {"intent":"numbers","lang":"en"}
"dropping something friday" -> {"intent":"new_song","lang":"en","weekday":"Friday"}
"tengo 2700 seguidores en tiktok" -> {"intent":"metric_report","lang":"es","name":"tiktok_followers","value":2700}
"can you post this for me?" -> {"intent":"ask_to_post","lang":"en"}
"what's the goal" -> {"intent":"goal","lang":"en"}
"change the photo on my website" -> {"intent":"site_change","lang":"en","request":"change the photo on the website"}
Reply with ONE JSON object only.`;

export async function classifyIntent(
  ai: AiLike,
  text: string,
  today: { dateKey: string; weekdayName: string }
): Promise<Intent | null> {
  try {
    const out = await aiJson(
      ai,
      MODELS.text,
      [
        {
          role: "system",
          content: `${SYSTEM}\nToday is ${today.weekdayName} ${today.dateKey} (Los Angeles).`
        },
        { role: "user", content: text }
      ],
      IntentSchema,
      250
    );
    return validateIntent(out);
  } catch (_e) {
    return null;
  }
}
