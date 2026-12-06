/**
 * store.ts — SQLite persistence for the Slack app's own data.
 *
 * Tables:
 *   slack_installation  — one row per workspace (teamId, bot token)
 *   slack_channel       — purpose → channelId map per workspace
 *   slack_message       — requestId → {channelId, ts, status} for in-place card edits
 *   feed_seen           — feed items already posted (so polling never double-posts)
 *   slack_person        — hash of the roles a person's channel access was last synced for
 *   kv                  — small per-team snapshots (e.g. the team list, to post changes)
 *   pending_action      — an NL-agent proposal waiting for the user's Confirm click
 *
 * The app never stores keys, wallet secrets or agent API keys here.
 */

import { DatabaseSync } from "node:sqlite"; // built in (Node >= 22.5): no native build step
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// inside this package (gitignored via *.db), never next to other services
const DB_PATH = process.env.DB_PATH ?? path.join(__dirname, "../notslack.db");

const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS slack_installation (
    team_id    TEXT PRIMARY KEY,
    bot_token  TEXT NOT NULL,
    bot_user_id TEXT
  );

  CREATE TABLE IF NOT EXISTS slack_channel (
    team_id  TEXT NOT NULL,
    purpose  TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    PRIMARY KEY (team_id, purpose)
  );

  CREATE TABLE IF NOT EXISTS slack_message (
    request_id TEXT PRIMARY KEY,
    team_id    TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    ts         TEXT NOT NULL,
    status     TEXT
  );

  CREATE TABLE IF NOT EXISTS feed_seen (
    team_id TEXT NOT NULL,
    kind    TEXT NOT NULL,
    key     TEXT NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (team_id, kind, key)
  );

  CREATE TABLE IF NOT EXISTS slack_person (
    team_id       TEXT NOT NULL,
    slack_user_id TEXT NOT NULL,
    roles_hash    TEXT NOT NULL,
    PRIMARY KEY (team_id, slack_user_id)
  );

  CREATE TABLE IF NOT EXISTS kv (
    team_id TEXT NOT NULL,
    key     TEXT NOT NULL,
    value   TEXT NOT NULL,
    PRIMARY KEY (team_id, key)
  );

  CREATE TABLE IF NOT EXISTS bill (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id   TEXT NOT NULL,
    supplier  TEXT NOT NULL,
    amount    TEXT NOT NULL,
    token     TEXT NOT NULL,
    day       INTEGER NOT NULL,
    added_by  TEXT NOT NULL,
    last_run  TEXT
  );

  CREATE TABLE IF NOT EXISTS pending_action (
    id         TEXT PRIMARY KEY,
    team_id    TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    tool       TEXT NOT NULL,
    input      TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
try { db.exec("ALTER TABLE slack_message ADD COLUMN status TEXT"); } catch { /* column already there */ }

// ---------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------

export function saveInstallation(teamId: string, botToken: string, botUserId?: string) {
  db.prepare(`
    INSERT INTO slack_installation (team_id, bot_token, bot_user_id)
    VALUES (?, ?, ?)
    ON CONFLICT(team_id) DO UPDATE SET bot_token=excluded.bot_token, bot_user_id=excluded.bot_user_id
  `).run(teamId, botToken, botUserId ?? null);
}

export function getInstallation(teamId: string): { botToken: string; botUserId?: string } | null {
  const row = db
    .prepare("SELECT bot_token, bot_user_id FROM slack_installation WHERE team_id = ?")
    .get(teamId) as { bot_token: string; bot_user_id: string | null } | undefined;
  if (!row) return null;
  return { botToken: row.bot_token, botUserId: row.bot_user_id ?? undefined };
}

// ---------------------------------------------------------------------------
// Channel map
// ---------------------------------------------------------------------------

export type Purpose =
  | "ns-approvals"
  | "ns-treasury"
  | "ns-transactions"
  | "ns-suppliers"
  | "ns-team"
  | "ns-agents"
  | "ns-settings"
  | "ns-activity"
  | "ns-alerts";

export function saveChannel(teamId: string, purpose: Purpose, channelId: string) {
  db.prepare(`
    INSERT INTO slack_channel (team_id, purpose, channel_id)
    VALUES (?, ?, ?)
    ON CONFLICT(team_id, purpose) DO UPDATE SET channel_id=excluded.channel_id
  `).run(teamId, purpose, channelId);
}

export function getChannel(teamId: string, purpose: Purpose): string | null {
  const row = db
    .prepare("SELECT channel_id FROM slack_channel WHERE team_id = ? AND purpose = ?")
    .get(teamId, purpose) as { channel_id: string } | undefined;
  return row?.channel_id ?? null;
}

export function getChannelMap(teamId: string): Partial<Record<Purpose, string>> {
  const rows = db
    .prepare("SELECT purpose, channel_id FROM slack_channel WHERE team_id = ?")
    .all(teamId) as { purpose: string; channel_id: string }[];
  return Object.fromEntries(rows.map((r) => [r.purpose, r.channel_id])) as Partial<Record<Purpose, string>>;
}

// ---------------------------------------------------------------------------
// Message map — requestId → where the card lives (for in-place edits)
// ---------------------------------------------------------------------------

export function saveMessage(requestId: string, teamId: string, channelId: string, ts: string, status?: string) {
  db.prepare(`
    INSERT INTO slack_message (request_id, team_id, channel_id, ts, status)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(request_id) DO UPDATE SET team_id=excluded.team_id, channel_id=excluded.channel_id, ts=excluded.ts, status=COALESCE(excluded.status, slack_message.status)
  `).run(requestId, teamId, channelId, ts, status ?? null);
}

export function setMessageStatus(requestId: string, status: string) {
  db.prepare("UPDATE slack_message SET status = ? WHERE request_id = ?").run(status, requestId);
}

export function getMessage(requestId: string): { teamId: string; channelId: string; ts: string; status: string | null } | null {
  const row = db
    .prepare("SELECT team_id, channel_id, ts, status FROM slack_message WHERE request_id = ?")
    .get(requestId) as { team_id: string; channel_id: string; ts: string; status: string | null } | undefined;
  if (!row) return null;
  return { teamId: row.team_id, channelId: row.channel_id, ts: row.ts, status: row.status };
}

// ---------------------------------------------------------------------------
// Installs, feed bookkeeping, person sync, snapshots, pending NL actions
// ---------------------------------------------------------------------------

export function installedTeams(): string[] {
  return (db.prepare("SELECT team_id FROM slack_installation").all() as { team_id: string }[]).map((r) => r.team_id);
}

/** True if the feed item was already handled; marks it handled otherwise. */
export function markSeen(teamId: string, kind: string, key: string): boolean {
  const r = db.prepare("INSERT OR IGNORE INTO feed_seen (team_id, kind, key, seen_at) VALUES (?, ?, ?, ?)").run(teamId, kind, key, Date.now());
  return r.changes === 0;
}
export function hasSeenAny(teamId: string, kind: string): boolean {
  return !!db.prepare("SELECT 1 FROM feed_seen WHERE team_id = ? AND kind = ? LIMIT 1").get(teamId, kind);
}
export function pruneSeen(olderThanMs = 14 * 24 * 3600 * 1000) {
  db.prepare("DELETE FROM feed_seen WHERE seen_at < ?").run(Date.now() - olderThanMs);
}

export function getRolesHash(teamId: string, userId: string): string | null {
  const row = db.prepare("SELECT roles_hash FROM slack_person WHERE team_id = ? AND slack_user_id = ?").get(teamId, userId) as { roles_hash: string } | undefined;
  return row?.roles_hash ?? null;
}
export function setRolesHash(teamId: string, userId: string, hash: string) {
  db.prepare(`INSERT INTO slack_person (team_id, slack_user_id, roles_hash) VALUES (?, ?, ?)
    ON CONFLICT(team_id, slack_user_id) DO UPDATE SET roles_hash=excluded.roles_hash`).run(teamId, userId, hash);
}

export function getKv(teamId: string, key: string): string | null {
  const row = db.prepare("SELECT value FROM kv WHERE team_id = ? AND key = ?").get(teamId, key) as { value: string } | undefined;
  return row?.value ?? null;
}
export function setKv(teamId: string, key: string, value: string) {
  db.prepare("INSERT INTO kv (team_id, key, value) VALUES (?, ?, ?) ON CONFLICT(team_id, key) DO UPDATE SET value=excluded.value").run(teamId, key, value);
}

/** Single use read-and-delete of a kv row (so two clicks cannot both win). */
export function takeKv(teamId: string, key: string): string | null {
  const row = db.prepare("DELETE FROM kv WHERE team_id = ? AND key = ? RETURNING value").get(teamId, key) as { value: string } | undefined;
  return row?.value ?? null;
}

export type PendingAction = { id: string; teamId: string; userId: string; channelId: string; tool: string; input: Record<string, any>; createdAt: number };
export function savePendingAction(a: PendingAction) {
  db.prepare("INSERT INTO pending_action (id, team_id, user_id, channel_id, tool, input, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(a.id, a.teamId, a.userId, a.channelId, a.tool, JSON.stringify(a.input), a.createdAt);
}
export function peekPendingAction(id: string): PendingAction | null {
  const row = db.prepare("SELECT * FROM pending_action WHERE id = ?").get(id) as any;
  if (!row) return null;
  return { id: row.id, teamId: row.team_id, userId: row.user_id, channelId: row.channel_id, tool: row.tool, input: JSON.parse(row.input), createdAt: row.created_at };
}
/** Single use: returns the action and deletes it (so a double click or a retry cannot run it twice). */
export function takePendingAction(id: string): PendingAction | null {
  const row = db.prepare("SELECT * FROM pending_action WHERE id = ?").get(id) as any;
  if (!row) return null;
  const gone = db.prepare("DELETE FROM pending_action WHERE id = ?").run(id);
  if (gone.changes === 0) return null;
  return { id: row.id, teamId: row.team_id, userId: row.user_id, channelId: row.channel_id, tool: row.tool, input: JSON.parse(row.input), createdAt: row.created_at };
}
export function prunePendingActions(maxAgeMs = 3600_000) {
  db.prepare("DELETE FROM pending_action WHERE created_at < ?").run(Date.now() - maxAgeMs);
}

// ---------------------------------------------------------------------------
// Recurring bills (the Recurring Bills agent pays these once a month, on `day`)
// ---------------------------------------------------------------------------
export type Bill = { id: number; teamId: string; supplier: string; amount: string; token: string; day: number; addedBy: string; lastRun: string | null };
const billOf = (r: any): Bill => ({ id: r.id, teamId: r.team_id, supplier: r.supplier, amount: r.amount, token: r.token, day: r.day, addedBy: r.added_by, lastRun: r.last_run });
export function addBill(teamId: string, b: { supplier: string; amount: string; token: string; day: number; addedBy: string }): number {
  const r = db.prepare("INSERT INTO bill (team_id, supplier, amount, token, day, added_by) VALUES (?, ?, ?, ?, ?, ?)").run(teamId, b.supplier, b.amount, b.token, b.day, b.addedBy);
  return Number(r.lastInsertRowid);
}
export const listBills = (teamId: string): Bill[] => (db.prepare("SELECT * FROM bill WHERE team_id = ? ORDER BY day, id").all(teamId) as any[]).map(billOf);
export const removeBill = (teamId: string, id: number): boolean => db.prepare("DELETE FROM bill WHERE team_id = ? AND id = ?").run(teamId, id).changes > 0;
export const markBillRun = (id: number, ym: string) => void db.prepare("UPDATE bill SET last_run = ? WHERE id = ?").run(ym, id);
