import { z } from "zod";
import { imageMessage } from "./ai";
import { KNOWN_SONGS } from "./config";

export const MediaSchema = z.object({
  kind: z.enum(["stats", "story"]),
  metric: z
    .enum([
      "spotify_followers",
      "spotify_monthly_listeners",
      "instagram_followers",
      "tiktok_followers",
      "youtube_subs",
      "song_plays"
    ])
    .nullish(),
  value: z.number().nullish(),
  caption_es: z.string().nullish(),
  caption_en: z.string().nullish(),
  song: z.string().nullish(),
  best_song: z.string().nullish()
});

export function visionMessages(bytes: Uint8Array, isVideo: boolean) {
  return imageMessage(
    `You look at one image from a musician's phone. If it is a screenshot of numbers from an app (followers, listeners, plays), set kind=stats, metric (one of spotify_followers, spotify_monthly_listeners, instagram_followers, tiktok_followers, youtube_subs, song_plays) and value as a plain integer. Otherwise kind=story: write caption_es and caption_en (max 80 chars each, friendly) and pick the best song from: ${KNOWN_SONGS.join(", ")}.\nExamples: {"kind":"stats","metric":"spotify_followers","value":12040} or {"kind":"story","caption_es":"Directo del estudio","caption_en":"Live from the studio","song":"Cadena"}\nReply with ONE JSON object only.`,
    isVideo
      ? "This is a thumbnail of a short video. It is never a stats screenshot."
      : "What is this image?",
    bytes
  );
}
