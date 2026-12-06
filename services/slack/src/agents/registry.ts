/**
 * agents/registry.ts — per-workspace agent state: on/off, last run, and "has it got the key it needs".
 */
import { getKv, setKv } from "../store.js";
import type { AgentDef } from "./catalog.js";

export type Status = "active" | "off" | "needs-key" | "flags-only";

export const isEnabled = (teamId: string, id: string) => getKv(teamId, `agent:${id}:off`) !== "1";
export const setEnabled = (teamId: string, id: string, on: boolean) => setKv(teamId, `agent:${id}:off`, on ? "0" : "1");

export function recordRun(teamId: string, id: string, note: string) {
  setKv(teamId, `agent:${id}:run`, JSON.stringify({ at: new Date().toISOString(), note: note.slice(0, 140) }));
}
export function lastRun(teamId: string, id: string): { at: string; note: string } | null {
  const raw = getKv(teamId, `agent:${id}:run`);
  return raw ? JSON.parse(raw) : null;
}

export function statusOf(teamId: string, a: AgentDef, env: NodeJS.ProcessEnv = process.env): Status {
  if (!isEnabled(teamId, a.id)) return "off";
  if (a.needs && !env[a.needs]) return a.alertsWithoutKey ? "flags-only" : "needs-key";
  return "active";
}

/** Run a job once per UTC day, after `hour`. Returns true when it should run now. */
export function dueDaily(teamId: string, id: string, hour: number, now = new Date()): boolean {
  if (now.getUTCHours() < hour) return false;
  const today = now.toISOString().slice(0, 10);
  if (getKv(teamId, `agent:${id}:day`) === today) return false;
  setKv(teamId, `agent:${id}:day`, today);
  return true;
}
