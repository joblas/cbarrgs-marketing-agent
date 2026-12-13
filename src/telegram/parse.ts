/** Parse "12,040", "12.040", "2.5K", "1.2M", "65.4K" into a number. */
export function parseCount(raw: string): number | null {
  const s = raw.trim().replace(/\s+/g, "");
  const m = s.match(/^([\d.,]+)([kKmM])?$/);
  if (!m) return null;
  let num = m[1];
  const suffix = m[2]?.toLowerCase();
  if (suffix) {
    num = num.replace(/,/g, ".");
    const v = parseFloat(num);
    if (!Number.isFinite(v)) return null;
    return Math.round(v * (suffix === "k" ? 1e3 : 1e6));
  }
  // thousands separators: groups of exactly three digits
  if (/^\d{1,3}([.,]\d{3})+$/.test(num)) num = num.replace(/[.,]/g, "");
  else num = num.replace(/,/g, ".");
  const v = parseFloat(num);
  return Number.isFinite(v) ? Math.round(v) : null;
}

/** First number-looking token in a free text (voice/text replies). */
export function findNumber(text: string): number | null {
  const m = text.match(/\d[\d.,]*\s*[kKmM]?\b/);
  return m ? parseCount(m[0]) : null;
}

/** Spotify public artist page: "... 65.4K monthly listeners". */
export function parseSpotifyListeners(html: string): number | null {
  const m = html.match(/([\d.,]+\s*[KkMm]?)\s+monthly listeners/i);
  return m ? parseCount(m[1]) : null;
}

/** Instagram public profile og:description: "2,538 Followers, 300 Following...". */
export function parseInstagramFollowers(html: string): number | null {
  let hay = html;
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/og:description/i.test(tag)) continue;
    const c = tag.match(/content=["']([^"']*)["']/i);
    if (c) hay = c[1];
    break;
  }
  const m = hay.match(/([\d.,]+\s*[KkMm]?)\s+Followers/i);
  return m ? parseCount(m[1]) : null;
}

/** YouTube public channel page: "1.74K subscribers". */
export function parseYoutubeSubs(html: string): number | null {
  const m = html.match(/([\d.,]+\s*[KkMm]?)\s+subscribers/i);
  return m ? parseCount(m[1]) : null;
}
