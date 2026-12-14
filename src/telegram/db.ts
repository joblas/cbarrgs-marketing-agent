import { addDaysKey, weekdayOfKey } from "./time";

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;

/** Minimal synchronous SQL surface (DO SQLite in prod, sql.js in tests). */
export interface Db {
  all<T = Row>(query: string, ...params: SqlValue[]): T[];
  run(query: string, ...params: SqlValue[]): void;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS metrics (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, value REAL NOT NULL, source TEXT NOT NULL, as_of TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_metrics_name ON metrics (name, as_of)`,
  `CREATE TABLE IF NOT EXISTS goals (name TEXT PRIMARY KEY, baseline REAL, target REAL, baseline_date TEXT, target_date TEXT)`,
  `CREATE TABLE IF NOT EXISTS releases (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL DEFAULT '', release_date TEXT NOT NULL, weekday TEXT, pitched INTEGER NOT NULL DEFAULT 0, day7_plays INTEGER, day28_plays INTEGER, last_plays INTEGER, last_plays_days INTEGER, checklist TEXT NOT NULL DEFAULT '[0,0,0]', tip_sent INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, ts TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS decisions (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS chat_state (chat_id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT 'en', mute_until INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0, last_daily_sent TEXT, intro_sent INTEGER NOT NULL DEFAULT 0, intro_date TEXT, setup_step INTEGER NOT NULL DEFAULT 0, lapse_alerted INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS site_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, text TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'en', file_ids TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'queued', ts INTEGER NOT NULL, reply TEXT)`,
  `CREATE TABLE IF NOT EXISTS processed_updates (update_id INTEGER PRIMARY KEY)`,
  `CREATE TABLE IF NOT EXISTS pending_confirmation (chat_id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bot_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, place TEXT NOT NULL, message TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)`
];

export const METRIC_NAMES = [
  "spotify_followers",
  "instagram_followers",
  "tiktok_followers",
  "youtube_subs",
  "spotify_monthly_listeners",
  "youtube_views"
] as const;
export type MetricName = (typeof METRIC_NAMES)[number];

export const BASELINE_DATE = "2026-11-11";
export const TARGET_DATE = "2027-02-09";

const GOAL_SEED: [MetricName, number, number][] = [
  ["spotify_followers", 11355, 13500],
  ["instagram_followers", 2538, 4000],
  ["tiktok_followers", 242, 1500],
  ["youtube_subs", 1740, 2500]
];

/**
 * Safe, idempotent migration: rows written by Joe's /try test mode carry
 * test = 1 and are excluded from every real read (numbers, /status, daily).
 */
function ensureTestColumn(db: Db, table: "posts" | "releases"): void {
  const cols = db.all<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === "test"))
    db.run(`ALTER TABLE ${table} ADD COLUMN test INTEGER NOT NULL DEFAULT 0`);
}

export function initDb(db: Db): void {
  for (const s of SCHEMA) db.run(s);
  ensureTestColumn(db, "posts");
  ensureTestColumn(db, "releases");
  if (getDecision(db, "seeded_v1")) return;
  for (const [name, base, target] of GOAL_SEED) {
    db.run(
      `INSERT OR IGNORE INTO goals (name, baseline, target, baseline_date, target_date) VALUES (?,?,?,?,?)`,
      name,
      base,
      target,
      BASELINE_DATE,
      TARGET_DATE
    );
    db.run(
      `INSERT INTO metrics (name, value, source, as_of) VALUES (?,?,?,?)`,
      name,
      base,
      "seed",
      BASELINE_DATE
    );
  }
  for (const [v, d] of [
    [59709, BASELINE_DATE],
    [65400, "2026-12-13"]
  ] as const) {
    db.run(
      `INSERT INTO metrics (name, value, source, as_of) VALUES (?,?,?,?)`,
      "spotify_monthly_listeners",
      v,
      "seed",
      d
    );
  }
  const wd = (k: string) =>
    [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday"
    ][weekdayOfKey(k)];
  db.run(
    `INSERT INTO releases (title, release_date, weekday, last_plays, last_plays_days) VALUES (?,?,?,?,?)`,
    "No Vengas A llorar",
    "2026-10-23",
    wd("2026-10-23"),
    7756,
    19
  );
  // Newest single: title unknown until Carlos says it.
  db.run(
    `INSERT INTO releases (title, release_date, weekday) VALUES (?,?,?)`,
    "",
    "2026-12-11",
    wd("2026-12-11")
  );
  setDecision(db, "next_single_target_7d", "7756");
  setDecision(db, "seeded_v1", "1");
}

export function getDecision(db: Db, key: string): string | null {
  const r = db.all<{ value: string | null }>(
    `SELECT value FROM decisions WHERE key = ?`,
    key
  );
  return r[0]?.value ?? null;
}

export function setDecision(db: Db, key: string, value: string): void {
  db.run(
    `INSERT INTO decisions (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value
  );
}

export type ChatState = {
  chat_id: string;
  lang: "es" | "en";
  mute_until: number;
  last_seen: number;
  last_daily_sent: string | null;
  intro_sent: number;
  intro_date: string | null;
  setup_step: number;
  lapse_alerted: number;
};

export function getChat(db: Db, chatId: string): ChatState {
  db.run(`INSERT OR IGNORE INTO chat_state (chat_id) VALUES (?)`, chatId);
  return db.all<ChatState>(
    `SELECT * FROM chat_state WHERE chat_id = ?`,
    chatId
  )[0];
}

export function updateChat(
  db: Db,
  chatId: string,
  patch: Partial<Omit<ChatState, "chat_id">>
): void {
  getChat(db, chatId);
  for (const [k, v] of Object.entries(patch)) {
    if (!/^[a-z_]+$/.test(k)) continue;
    db.run(
      `UPDATE chat_state SET ${k} = ? WHERE chat_id = ?`,
      v as SqlValue,
      chatId
    );
  }
}

export function logActivity(db: Db, ts: number, kind: string, detail: string) {
  db.run(
    `INSERT INTO activity (ts, kind, detail) VALUES (?,?,?)`,
    ts,
    kind,
    detail.slice(0, 300)
  );
  db.run(
    `DELETE FROM activity WHERE id < (SELECT MAX(id) FROM activity) - 300`
  );
}

export function logError(db: Db, ts: number, place: string, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`[bot] ${place}:`, message);
  try {
    db.run(
      `INSERT INTO bot_errors (ts, place, message) VALUES (?,?,?)`,
      ts,
      place,
      message.slice(0, 300)
    );
    db.run(
      `DELETE FROM bot_errors WHERE id < (SELECT MAX(id) FROM bot_errors) - 200`
    );
  } catch (_e) {
    // logging must never throw
  }
}

export function addHistory(
  db: Db,
  chatId: string,
  role: "user" | "assistant",
  text: string,
  ts: number
) {
  db.run(
    `INSERT INTO history (chat_id, role, text, ts) VALUES (?,?,?,?)`,
    chatId,
    role,
    text.slice(0, 500),
    ts
  );
  db.run(
    `DELETE FROM history WHERE chat_id = ? AND id NOT IN (SELECT id FROM history WHERE chat_id = ? ORDER BY id DESC LIMIT 30)`,
    chatId,
    chatId
  );
}

export function recentHistory(db: Db, chatId: string, n = 8) {
  return db
    .all<{ role: "user" | "assistant"; text: string }>(
      `SELECT role, text FROM history WHERE chat_id = ? ORDER BY id DESC LIMIT ?`,
      chatId,
      n
    )
    .reverse();
}

const SRC_RANK: Record<string, number> = { carlos: 3, scrape: 2, seed: 1 };
const CARLOS_FRESH_DAYS = 30;

/**
 * Current value for a metric. A Carlos report from the last 30 days beats a
 * scrape; otherwise the newest as_of wins (ties carlos > scrape). Seed is
 * only used when nothing else exists.
 */
export function currentMetric(db: Db, name: string, todayKey?: string) {
  const rows = db.all<{
    value: number;
    source: string;
    as_of: string;
    id: number;
  }>(
    `SELECT id, value, source, as_of FROM metrics WHERE name = ? AND source != 'test' ORDER BY as_of DESC, id DESC`,
    name
  );
  if (!rows.length) return null;
  const real = rows.filter((r) => r.source !== "seed");
  if (!real.length) return rows[0];
  const today = todayKey ?? real[0].as_of;
  const cutoff = addDaysKey(today, -CARLOS_FRESH_DAYS);
  const fresh = real.find((r) => r.source === "carlos" && r.as_of >= cutoff);
  if (fresh) return fresh;
  const top = real.filter((r) => r.as_of === real[0].as_of);
  top.sort(
    (a, b) =>
      (SRC_RANK[b.source] ?? 0) - (SRC_RANK[a.source] ?? 0) || b.id - a.id
  );
  return top[0];
}

export function baselineOf(db: Db, name: string): number | null {
  return (
    db.all<{ baseline: number }>(
      `SELECT baseline FROM goals WHERE name = ?`,
      name
    )[0]?.baseline ?? null
  );
}

export function saveMetric(
  db: Db,
  name: string,
  value: number,
  source: "carlos" | "scrape" | "seed" | "test",
  asOf: string
) {
  db.run(
    `INSERT INTO metrics (name, value, source, as_of) VALUES (?,?,?,?)`,
    name,
    value,
    source,
    asOf
  );
}

export function postsThisWeek(
  db: Db,
  weekStartMs: number,
  test = false
): number {
  return (
    db.all<{ n: number }>(
      `SELECT COUNT(DISTINCT ts) AS n FROM posts WHERE ts >= ? AND test = ?`,
      new Date(weekStartMs).toISOString(),
      test ? 1 : 0
    )[0]?.n ?? 0
  );
}

export { addDaysKey };
