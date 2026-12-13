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

/** Structured output validated by zod; throws if the model output is invalid. */
export async function aiJson<T>(
  ai: AiLike,
  model: string,
  messages: ChatMsg[],
  schema: z.ZodType<T>,
  maxTokens = 400
): Promise<T> {
  const res = await ai.run(model, {
    messages,
    max_tokens: maxTokens,
    response_format: {
      type: "json_schema",
      json_schema: z.toJSONSchema(schema)
    }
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
  const res = (await ai.run(MODELS.whisper, { audio: toBase64(bytes) })) as {
    text?: string;
    transcription_info?: { language?: string };
  };
  return {
    text: (res?.text ?? "").trim(),
    language: res?.transcription_info?.language
  };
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
