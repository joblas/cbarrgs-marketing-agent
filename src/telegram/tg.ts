export type InlineButton = { text: string; callback_data: string };
export type ReplyMarkup =
  | { inline_keyboard: InlineButton[][] }
  | { remove_keyboard: true }
  | {
      keyboard: { text: string }[][];
      is_persistent: boolean;
      resize_keyboard: boolean;
    };

export const MAX_BYTES = 10 * 1024 * 1024;

/** Read a response body, refusing anything over `max` bytes (header or actual). */
export async function readCapped(
  res: Response,
  max = MAX_BYTES
): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > max) throw new Error("body too large");
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > max) throw new Error("body too large");
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new Error("body too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export type TgFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type TgClient = ReturnType<typeof createTg>;

export function createTg(token: string, doFetch: TgFetch) {
  const api = (method: string) =>
    `https://api.telegram.org/bot${token}/${method}`;
  async function call(method: string, body: unknown) {
    const res = await doFetch(api(method), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(`telegram ${method} failed: ${res.status}`);
    return (await res.json().catch(() => ({}))) as {
      result?: { message_id?: number };
    };
  }
  return {
    async sendMessage(
      chatId: string | number,
      text: string,
      markup?: ReplyMarkup
    ) {
      await call("sendMessage", {
        chat_id: chatId,
        text,
        ...(markup ? { reply_markup: markup } : {})
      });
    },
    async answerCallback(id: string) {
      await call("answerCallbackQuery", { callback_query_id: id }).catch(
        () => {}
      );
    },
    async editMarkup(
      chatId: string | number,
      messageId: number,
      markup: ReplyMarkup
    ) {
      await call("editMessageReplyMarkup", {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: markup
      });
    },
    async download(fileId: string): Promise<Uint8Array> {
      const info = (await call("getFile", { file_id: fileId })) as {
        result?: { file_path?: string; file_size?: number };
      };
      const path = info.result?.file_path;
      if (!path) throw new Error("telegram getFile: no file_path");
      if ((info.result?.file_size ?? 0) > MAX_BYTES)
        throw new Error("telegram file too large");
      const res = await doFetch(
        `https://api.telegram.org/file/bot${token}/${path}`
      );
      if (!res.ok) throw new Error(`telegram file download: ${res.status}`);
      return readCapped(res);
    }
  };
}
