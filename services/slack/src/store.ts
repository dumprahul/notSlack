/**
 * store.ts — SQLite persistence for the Slack app's own data.
 *
 * Three tables:
 *   slack_installation  — one row per workspace (teamId, bot token)
 *   slack_channel       — purpose → channelId map per business
 *   slack_message       — requestId → {channelId, ts} for in-place card edits
 *
 * The app never stores keys, wallet secrets or agent API keys here.
 */

import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH ?? path.join(__dirname, "../../notslack.db");

const db = new Database(DB_PATH);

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
    ts         TEXT NOT NULL
  );
`);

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

export function saveMessage(requestId: string, teamId: string, channelId: string, ts: string) {
  db.prepare(`
    INSERT INTO slack_message (request_id, team_id, channel_id, ts)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(request_id) DO UPDATE SET team_id=excluded.team_id, channel_id=excluded.channel_id, ts=excluded.ts
  `).run(requestId, teamId, channelId, ts);
}

export function getMessage(requestId: string): { teamId: string; channelId: string; ts: string } | null {
  const row = db
    .prepare("SELECT team_id, channel_id, ts FROM slack_message WHERE request_id = ?")
    .get(requestId) as { team_id: string; channel_id: string; ts: string } | undefined;
  if (!row) return null;
  return { teamId: row.team_id, channelId: row.channel_id, ts: row.ts };
}
