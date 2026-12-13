// Bot-wide constants. Nothing here is secret; secrets come from env bindings.

// Instagram lane switch. false (default): the bot only READS Instagram
// (follower count shown in "My numbers"); it never suggests, drafts or logs
// anything for Instagram. true: original brief behaviour (Stories flow).
export const INSTAGRAM_LANE = false;

// Content language. Joe's decision 2026-12-13: "Carlos speaks perfect English
// so that should be the standard." false (default): ideas, captions and
// words-on-screen are English only. true: Spanish + English (original brief).
// Independent of this flag, the bot still replies in Spanish when Carlos
// writes or speaks Spanish; unsolicited messages are always English.
export const BILINGUAL_CONTENT = false;

// Public profile handle (public information, not a secret).
export const INSTAGRAM_HANDLE = "cbarrgs";
export const SPOTIFY_ARTIST_URL =
  "https://open.spotify.com/artist/4qRI7BqjuKH3ulYQrEYnLa";

export const TIME_ZONE = "America/Los_Angeles";
export const DAILY_HOUR = 11;
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 9;
export const TICK_MS = 15 * 60 * 1000;
export const LAPSE_DAYS = 7;

export const KNOWN_SONGS = [
  "No Vengas A llorar",
  "After Party",
  "Let Me Know",
  "Cadena",
  "Almohada"
];

export const MODELS = {
  whisper: "@cf/openai/whisper-large-v3-turbo",
  vision: "@cf/meta/llama-4-scout-17b-16e-instruct",
  text: "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
} as const;

export type Lang = "es" | "en";
