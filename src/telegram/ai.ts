import { z } from "zod";
import { MODELS } from "./config";

export interface AiLike {
  run(model: string, input: unknown): Promise<unknown>;
}

type ChatMsg = { role: "system" | "user" | "assistant"; content: unknown };

function pickResponse(res: unknown): unknown {
  if (res && typeof res === "object" && "response" in res)
    return (res as { response: unknown }).response;
  return res;
}

export function extractJson(raw: unknown): unknown {
  if (raw && typeof raw === "object") return raw;
  const s = String(raw ?? "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON in model output");
  return JSON.parse(s.slice(start, end + 1));
}

export async function aiText(
  ai: AiLike,
  messages: ChatMsg[],
  maxTokens = 200
): Promise<string> {
  const res = await ai.run(MODELS.text, { messages, max_tokens: maxTokens });
  return String(pickResponse(res) ?? "").trim();
}

/**
 * Structured output validated by zod; throws if the model output is invalid.
 * No response_format on purpose: on llama-3.3-70b-fp8-fast json_schema wrecks
 * accuracy and json_object emits junk. Prompt + few-shot + extractJson + zod works.
 */
export async function aiJson<T>(
  ai: AiLike,
  model: string,
  messages: ChatMsg[],
  schema: z.ZodType<T>,
  maxTokens = 400
): Promise<T> {
  const res = await ai.run(model, {
    messages,
    max_tokens: maxTokens
  });
  return schema.parse(extractJson(pickResponse(res)));
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH)
    bin += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(bin);
}

export async function transcribe(
  ai: AiLike,
  bytes: Uint8Array
): Promise<{ text: string; language?: string }> {
  type WhisperRes = {
    text?: string;
    transcription_info?: { language?: string };
  };
  const audio = toBase64(bytes);
  const first = (await ai.run(MODELS.whisper, { audio })) as WhisperRes;
  const lang1 = first?.transcription_info?.language?.toLowerCase();
  // Whisper guesses wrong on short clips (Spanish heard as Catalan). Carlos
  // speaks Spanish or English only, so re-run forced to Spanish otherwise.
  if (lang1 && lang1 !== "es" && lang1 !== "en") {
    const second = (await ai.run(MODELS.whisper, {
      audio,
      language: "es"
    })) as WhisperRes;
    const text = (second?.text ?? "").trim();
    if (text) return { text, language: "es" };
  }
  return { text: (first?.text ?? "").trim(), language: lang1 };
}

export function imageMessage(
  system: string,
  prompt: string,
  bytes: Uint8Array,
  mime = "image/jpeg"
): ChatMsg[] {
  return [
    { role: "system", content: system },
    {
      role: "user",
      content: [
        { type: "text", text: prompt },
        {
          type: "image_url",
          image_url: { url: `data:${mime};base64,${toBase64(bytes)}` }
        }
      ]
    }
  ];
}
