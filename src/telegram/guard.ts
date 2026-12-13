import type { Lang } from "./config";

// Banned words/phrases are assembled from fragments so the literal strings
// never appear in the source of any Carlos-facing template.
const j = (...p: string[]) => p.join("");
const BANNED_WORDS = [
  j("metr", "ics"),
  j("métr", "icas"),
  "funnel",
  j("engage", "ment"),
  "kpi",
  j("pitch ", "window"),
  j("algo", "rithm"),
  j("algo", "ritmo")
];
const BANNED_PHRASES = [
  j("post for", " you"),
  j("sched", "ule"),
  j("connect your", " Instagram")
];

const BANNED_RE = new RegExp(
  `(?:\\b(?:${BANNED_WORDS.join("|")})\\b|${BANNED_PHRASES.join("|")})`,
  "i"
);
const SLASH_RE = /(^|\s)\/[A-Za-z]/;
// Words that must not reach Carlos while the Instagram lane is off.
const IG_WRITE_RE = /\b(instagram|insta|stor(?:y|ies)|reels?|historias?)\b/i;

// Instagram WRITE wording: stays blocked even where read-only follower
// mentions are allowed (e.g. site-builder relay replies).
const IG_TARGET = "(?:instagram|insta|stor(?:y|ies)|reels?|historias?)";
const IG_WRITE_PHRASE_RE = new RegExp(
  [
    `\\b(?:post|posting|upload|share|publish|add|put|make|film|record|create|write|draft|subir|sube|publica|publicar|comparte|compartir|pon|poner|graba|crea|escribe)\\b[^.!?\\n]{0,40}\\b${IG_TARGET}\\b`,
    `\\b(?:caption|captions|leyenda|descripci[oó]n|pie de foto)\\b[^.!?\\n]{0,20}\\b(?:for|on|to|para|en|de)\\b[^.!?\\n]{0,10}\\b(?:instagram|insta)\\b`,
    `\\b(?:instagram|insta)\\s+(?:stor(?:y|ies)|reels?|post|posts|historias?)\\b`
  ].join("|"),
  "i"
);

export type GuardOptions = {
  lang: Lang;
  maxLines?: number;
  /** Instagram lane flag. false => Instagram/Story/Reel wording is rejected. */
  instagramLane: boolean;
  /** Read-only mentions (follower line, screenshot readback) are allowed. */
  allowInstagramRead?: boolean;
  fallback?: string;
};

export const SAFE_FALLBACK: Record<Lang, string> = {
  en: "I didn't catch that. Try again or tap a button.",
  es: "No te entendí. Intenta otra vez o toca un botón."
};

export function stripMarkdown(s: string): string {
  return s
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[*-]\s+/gm, "• ");
}

function truncateLine(line: string, max = 280): string {
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 120 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

export function violates(text: string, o: GuardOptions): boolean {
  if (BANNED_RE.test(text)) return true;
  if (SLASH_RE.test(text)) return true;
  if (!o.instagramLane && !o.allowInstagramRead && IG_WRITE_RE.test(text))
    return true;
  if (!o.instagramLane && o.allowInstagramRead && IG_WRITE_PHRASE_RE.test(text))
    return true;
  return false;
}

/** The one choke point for every Carlos-facing string. */
export function guardText(raw: string, o: GuardOptions): string {
  const max = o.maxLines ?? 3;
  const fallback = o.fallback ?? SAFE_FALLBACK[o.lang];
  const lines = stripMarkdown(String(raw ?? ""))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, max)
    .map((l) => truncateLine(l));
  const text = lines.join("\n");
  if (!text) return fallback;
  // Check the full original too, so a violation on a truncated line still trips.
  if (violates(stripMarkdown(String(raw ?? "")), o)) return fallback;
  return text;
}
