// Code-owned default served by /api/news when no stored row carries the current
// NEWS_VERSION. Deliberately empty: this worker has no source for the current
// release, so any release named here goes stale. Consumers read empty fields as
// "no news" and fall back to their own release-aware copy (the site's hero
// does). Bump NEWS_VERSION whenever this default changes: getNews() ignores any
// stored row written under an older version, so a deploy takes effect on its
// own. Rows written by the updateMarketingNews tool carry the current version
// and win until the next bump.
export const NEWS_VERSION = 3;
export const DEFAULT_NEWS = {
  headline: "",
  subheadline: "",
  ctaText: ""
};

export type NewsRow = {
  headline: string;
  subheadline: string;
  ctaText: string;
  version?: number | null;
};

export function pickNews(latest: NewsRow | undefined): NewsRow {
  if (latest && Number(latest.version ?? 0) >= NEWS_VERSION) {
    return {
      headline: latest.headline,
      subheadline: latest.subheadline,
      ctaText: latest.ctaText
    };
  }
  return DEFAULT_NEWS;
}
