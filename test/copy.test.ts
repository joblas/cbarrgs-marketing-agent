import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { botSystemPrompt } from "../src/telegram/prompt";
import { buildCopy, METRIC_LABEL, type Copy } from "../src/telegram/copy";

function allStrings(c: Copy): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  const skip = new Set(["numbersFull", "numbersCompact"]); // read-only follower lines
  for (const [k, v] of Object.entries(c)) {
    if (skip.has(k)) continue;
    if (typeof v === "function") {
      if (k === "formatIdea")
        c.ideaFallbacks.forEach((i) => out.push(c.formatIdea(i)));
      else if (k === "formatMedia")
        out.push(c.formatMedia({ es: "a", en: "b", song: "Cadena" }));
      else if (k === "readback" || k === "savedMetric")
        continue; // metric labels are read-only mentions
      else
        out.push(
          ...[0, 1, 2].map((i) =>
            String(
              (v as (...a: unknown[]) => unknown)(
                i === 0 ? "Song" : i === 1 ? 1 : "x",
                "y"
              )
            )
          )
        );
    } else walk(v);
  }
  return out;
}

describe("copy templates", () => {
  for (const lang of ["en", "es"] as const) {
    it(`lane off (${lang}): no Instagram/Story/Stories/Reel in any Carlos-facing template except read-only follower lines`, () => {
      const c = buildCopy(lang, false);
      const strings = allStrings(c);
      expect(strings.length).toBeGreaterThan(40);
      for (const s of strings)
        expect(s).not.toMatch(
          /instagram|\bstor(y|ies)\b|\breels?\b|historias?/i
        );
      expect(Object.values(c.platformLabels).join(" ")).toContain("TikTok");
      expect(c.platformOrder).toEqual(["tiktok", "youtube", "all"]);
      expect(c.platformLabels.all).toBe(lang === "en" ? "Both" : "Ambas");
    });
    it(`lane on (${lang}): the Story/Reel flow exists`, () => {
      const c = buildCopy(lang, true);
      expect(c.platformOrder).toEqual([
        "instagram",
        "tiktok",
        "youtube",
        "all"
      ]);
      expect(c.formatMedia({ es: "a", en: "b", song: "S" })).toMatch(/Reel/);
      expect(c.tiny.join(" ")).toMatch(/Stor/);
    });
    it(`numbers (${lang}) always include the read-only Instagram line`, () => {
      const c = buildCopy(lang, false);
      const d = {
        spotify: { v: 1, d: 0 },
        instagram: { v: 2538, d: 0 },
        tiktok: { v: 3, d: 0 },
        song: null,
        listeners: 65400
      };
      expect(c.numbersFull(d)).toContain("Instagram: 2,538");
      expect(c.numbersFull(d)).toContain("65,400");
      expect(METRIC_LABEL[lang].instagram_followers).toMatch(/Instagram/);
    });
  }

  it("system prompt (lane off) has no Instagram/Story/Reel wording", () => {
    for (const lang of ["en", "es"] as const) {
      const p = botSystemPrompt(false, lang);
      expect(p).not.toMatch(/instagram|stor(y|ies)|reels?/i);
    }
    expect(botSystemPrompt(true, "en")).toMatch(/Stories/);
  });

  it("acceptance 11: no banned phrases in the prompt or any template, runtime", () => {
    const re = /post for you|schedule|connect your instagram/i;
    for (const ig of [false, true])
      for (const lang of ["en", "es"] as const) {
        expect(botSystemPrompt(ig, lang)).not.toMatch(re);
        for (const s of allStrings(buildCopy(lang, ig)))
          expect(s).not.toMatch(re);
      }
  });

  it("acceptance 11: no banned phrases in the Telegram source files either", () => {
    const dir = new URL("../src/telegram/", import.meta.url);
    const re = /post for you|schedul|connect your instagram/i;
    for (const f of readdirSync(dir)) {
      expect(readFileSync(new URL(f, dir), "utf8"), f).not.toMatch(re);
    }
  });
});
