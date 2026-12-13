import { DurableObject } from "cloudflare:workers";
import { Bot, type TgUpdate } from "./bot";
import { BILINGUAL_CONTENT, INSTAGRAM_LANE } from "./config";
import { initDb, logError, type Db, type SqlValue } from "./db";
import { nextWake } from "./time";
import type { AiLike } from "./ai";

/** Dedicated Telegram state/queue DO (separate from the web chat agent). */
export class TelegramBot extends DurableObject<Env> {
  private bot: Bot;
  private db: Db;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.db = {
      all: <T>(q: string, ...p: SqlValue[]) =>
        sql.exec(q, ...p).toArray() as unknown as T[],
      run: (q: string, ...p: SqlValue[]) => {
        sql.exec(q, ...p).toArray();
      }
    };
    initDb(this.db);
    this.bot = new Bot({
      db: this.db,
      ai: env.AI as unknown as AiLike,
      fetch: (url, init) => fetch(url, init),
      now: () => Date.now(),
      cfg: {
        token: env.TELEGRAM_BOT_TOKEN,
        carlosChatId: env.CARLOS_CHAT_ID,
        joeChatId: env.JOE_CHAT_ID,
        instagramLane: INSTAGRAM_LANE,
        bilingual: BILINGUAL_CONTENT,
        youtubeChannelUrl: env.YOUTUBE_CHANNEL_URL
      }
    });
  }

  private async arm() {
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null)
      await this.ctx.storage.setAlarm(nextWake(Date.now()));
  }

  async handleUpdate(update: TgUpdate): Promise<void> {
    await this.arm();
    await this.bot.handleUpdate(update);
  }

  relayNext() {
    return this.bot.relayNext();
  }

  relayReply(body: { id: number; text: string; done: boolean }) {
    return this.bot.relayReply(body);
  }

  /** Cron safety net: make sure the alarm chain is alive and run a tick. */
  async wake(): Promise<void> {
    await this.alarm();
  }

  async alarm(): Promise<void> {
    try {
      await this.bot.tick();
    } catch (e) {
      logError(this.db, Date.now(), "alarm", e);
    } finally {
      await this.ctx.storage.setAlarm(nextWake(Date.now()));
    }
  }
}
