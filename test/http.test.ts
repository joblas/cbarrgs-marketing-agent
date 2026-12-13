import { describe, expect, it, vi } from "vitest";
import { routeBot, safeEqual, type BotStub } from "../src/telegram/http";

function setup(opts: { webhook?: string; relay?: string } = {}) {
  const calls = { updates: [] as unknown[], replies: [] as unknown[] };
  const pending: Promise<unknown>[] = [];
  const stub: BotStub = {
    handleUpdate: async (u) => {
      calls.updates.push(u);
    },
    relayNext: async () => ({ id: 3, text: "t", lang: "en", file_ids: [] }),
    relayReply: async (b) => {
      calls.replies.push(b);
      return { status: b.id === 404 ? 404 : 200 };
    }
  };
  const deps = {
    webhookSecret:
      "hook-secret" in opts ? undefined : (opts.webhook ?? "hook-secret"),
    relaySecret: opts.relay ?? "relay-secret",
    getBot: () => stub,
    waitUntil: (p: Promise<unknown>) => void pending.push(p)
  };
  return { deps, calls, pending };
}

const post = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
) =>
  new Request(`https://x.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });

describe("webhook secret", () => {
  it("403 with a wrong or missing secret header, nothing is processed", async () => {
    const { deps, calls } = setup();
    expect((await routeBot(post("/api/telegram", {}), deps))!.status).toBe(403);
    expect(
      (await routeBot(
        post(
          "/api/telegram",
          {},
          { "X-Telegram-Bot-Api-Secret-Token": "nope" }
        ),
        deps
      ))!.status
    ).toBe(403);
    expect(calls.updates).toHaveLength(0);
  });
  it("403 when the worker has no secret configured", async () => {
    const { deps } = setup();
    deps.webhookSecret = undefined;
    expect(
      (await routeBot(
        post("/api/telegram", {}, { "X-Telegram-Bot-Api-Secret-Token": "" }),
        deps
      ))!.status
    ).toBe(403);
  });
  it("200 fast with the right secret, processing deferred via waitUntil", async () => {
    const { deps, calls, pending } = setup();
    const res = await routeBot(
      post(
        "/api/telegram",
        { update_id: 1 },
        { "X-Telegram-Bot-Api-Secret-Token": "hook-secret" }
      ),
      deps
    );
    expect(res!.status).toBe(200);
    await Promise.all(pending);
    expect(calls.updates).toEqual([{ update_id: 1 }]);
  });
  it("does not claim other paths", async () => {
    const { deps } = setup();
    expect(
      await routeBot(new Request("https://x.test/api/news"), deps)
    ).toBeNull();
  });
});

describe("relay auth and contract", () => {
  const auth = { Authorization: "Bearer relay-secret" };
  it("401 without or with a wrong bearer", async () => {
    const { deps } = setup();
    for (const h of [
      {},
      { Authorization: "Bearer wrong" },
      { Authorization: "relay-secret" }
    ] as Record<string, string>[]) {
      expect(
        (await routeBot(
          new Request("https://x.test/api/relay/next", { headers: h }),
          deps
        ))!.status
      ).toBe(401);
      expect(
        (await routeBot(
          post("/api/relay/reply", { id: 1, text: "x", done: true }, h),
          deps
        ))!.status
      ).toBe(401);
    }
  });
  it("401 when no relay secret is configured", async () => {
    const { deps } = setup();
    deps.relaySecret = "";
    expect(
      (await routeBot(
        new Request("https://x.test/api/relay/next", {
          headers: { Authorization: "Bearer " }
        }),
        deps
      ))!.status
    ).toBe(401);
  });
  it("GET next returns {id,text,lang,file_ids}; 204 when empty", async () => {
    const { deps } = setup();
    const res = await routeBot(
      new Request("https://x.test/api/relay/next", { headers: auth }),
      deps
    );
    expect(await res!.json()).toEqual({
      id: 3,
      text: "t",
      lang: "en",
      file_ids: []
    });
    deps.getBot = () => ({
      ...setup().deps.getBot(),
      relayNext: async () => null
    });
    expect(
      (await routeBot(
        new Request("https://x.test/api/relay/next", { headers: auth }),
        deps
      ))!.status
    ).toBe(204);
  });
  it("POST reply validates the body and maps 404", async () => {
    const { deps, calls } = setup();
    expect(
      (await routeBot(
        post("/api/relay/reply", { id: 1, text: "ok", done: true }, auth),
        deps
      ))!.status
    ).toBe(200);
    expect(calls.replies).toEqual([{ id: 1, text: "ok", done: true }]);
    expect(
      (await routeBot(post("/api/relay/reply", { id: "1" }, auth), deps))!
        .status
    ).toBe(400);
    expect(
      (await routeBot(
        post("/api/relay/reply", { id: 404, text: "x", done: true }, auth),
        deps
      ))!.status
    ).toBe(404);
  });
  it("constant-time compare behaves", async () => {
    expect(await safeEqual("abc", "abc")).toBe(true);
    expect(await safeEqual("abc", "abd")).toBe(false);
    expect(await safeEqual("abc", "abcd")).toBe(false);
    vi.restoreAllMocks();
  });
});
