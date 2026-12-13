export type RelayJob = {
  id: number;
  text: string;
  lang: string;
  file_ids: string[];
};

export interface BotStub {
  handleUpdate(update: unknown): Promise<void>;
  relayNext(): Promise<RelayJob | null>;
  relayReply(body: {
    id: number;
    text: string;
    done: boolean;
  }): Promise<{ status: 200 | 404 | 409 }>;
}

export type BotRouteDeps = {
  webhookSecret?: string;
  relaySecret?: string;
  getBot(): BotStub;
  waitUntil(p: Promise<unknown>): void;
};

/** Constant-time string comparison (hash both sides, then XOR). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b))
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0 && a.length === b.length;
}

async function bearerOk(request: Request, secret?: string) {
  if (!secret) return false;
  const h = request.headers.get("Authorization") ?? "";
  const m = h.match(/^Bearer (.+)$/);
  return m ? safeEqual(m[1], secret) : false;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });

/** Returns null when the path is not a bot route. */
export async function routeBot(
  request: Request,
  deps: BotRouteDeps
): Promise<Response | null> {
  const { pathname } = new URL(request.url);

  if (pathname === "/api/telegram" && request.method === "POST") {
    const got = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
    if (!deps.webhookSecret || !(await safeEqual(got, deps.webhookSecret)))
      return new Response("Forbidden", { status: 403 });
    let update: unknown;
    try {
      update = await request.json();
    } catch (_e) {
      return new Response("OK"); // never make Telegram retry garbage
    }
    deps.waitUntil(
      deps
        .getBot()
        .handleUpdate(update)
        .catch((e) => console.error("handleUpdate failed:", e))
    );
    return new Response("OK");
  }

  if (pathname === "/api/relay/next" && request.method === "GET") {
    if (!(await bearerOk(request, deps.relaySecret)))
      return new Response("Unauthorized", { status: 401 });
    const job = await deps.getBot().relayNext();
    return job ? json(job) : new Response(null, { status: 204 });
  }

  if (pathname === "/api/relay/reply" && request.method === "POST") {
    if (!(await bearerOk(request, deps.relaySecret)))
      return new Response("Unauthorized", { status: 401 });
    let body: { id?: unknown; text?: unknown; done?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch (_e) {
      return json({ error: "bad json" }, 400);
    }
    if (
      typeof body.id !== "number" ||
      typeof body.text !== "string" ||
      typeof body.done !== "boolean"
    )
      return json(
        { error: "expected {id:number,text:string,done:boolean}" },
        400
      );
    const r = await deps
      .getBot()
      .relayReply({ id: body.id, text: body.text, done: body.done });
    if (r.status === 404) return json({ error: "unknown id" }, 404);
    if (r.status === 409) return json({ error: "already done" }, 409);
    return json({ ok: true });
  }

  return null;
}
