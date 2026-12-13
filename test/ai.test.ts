import { describe, expect, it } from "vitest";
import { aiJson, transcribe, type AiLike } from "../src/telegram/ai";
import { z } from "zod";
import { MODELS } from "../src/telegram/config";

function whisperAi(
  first: { text: string; language: string },
  forced?: { text: string; language: string }
) {
  const calls: Record<string, unknown>[] = [];
  const ai: AiLike = {
    async run(_m, input) {
      calls.push(input as Record<string, unknown>);
      const r = (input as { language?: string }).language ? forced : first;
      return { text: r?.text, transcription_info: { language: r?.language } };
    }
  };
  return { ai, calls };
}

describe("transcribe language rescue", () => {
  it("keeps a Spanish or English first pass (one call)", async () => {
    const w = whisperAi({ text: "hola", language: "es" });
    expect(await transcribe(w.ai, new Uint8Array([1]))).toEqual({
      text: "hola",
      language: "es"
    });
    expect(w.calls).toHaveLength(1);
    const e = whisperAi({ text: "hi", language: "en" });
    expect((await transcribe(e.ai, new Uint8Array([1]))).language).toBe("en");
    expect(e.calls).toHaveLength(1);
  });
  it("re-runs forced to Spanish when whisper says Catalan", async () => {
    const w = whisperAi(
      { text: "garbled", language: "ca" },
      { text: "Ya se envío un video a TikTok.", language: "es" }
    );
    const r = await transcribe(w.ai, new Uint8Array([1]));
    expect(r).toEqual({
      text: "Ya se envío un video a TikTok.",
      language: "es"
    });
    expect(w.calls).toHaveLength(2);
    expect(w.calls[1].language).toBe("es");
  });
  it("falls back to the first pass if the forced run is empty", async () => {
    const w = whisperAi(
      { text: "x", language: "ca" },
      { text: "", language: "es" }
    );
    expect((await transcribe(w.ai, new Uint8Array([1]))).text).toBe("x");
  });
});

describe("aiJson", () => {
  it("sends no response_format and strips unknown keys", async () => {
    let seen: Record<string, unknown> = {};
    const ai: AiLike = {
      async run(_m, input) {
        seen = input as Record<string, unknown>;
        return { response: 'Sure! {"a":1,"extra":true}' };
      }
    };
    const out = await aiJson(ai, MODELS.text, [], z.object({ a: z.number() }));
    expect(out).toEqual({ a: 1 });
    expect("response_format" in seen).toBe(false);
  });
});
