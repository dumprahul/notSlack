// Server-only: HMAC-signed calls to the Orchestrator (same wire format as @notslack/shared).
import { createHmac } from "node:crypto";

export const toWire = (v: unknown): string => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? { $bigint: x.toString() } : x));
export const fromWire = <T = unknown>(s: string): T =>
  JSON.parse(s, (_, x) => (x && typeof x === "object" && typeof x.$bigint === "string" && Object.keys(x).length === 1 ? BigInt(x.$bigint) : x));

const AUTH_HEADER = "x-notslack-auth";
function signBody(secret: string, body: string, now = Math.floor(Date.now() / 1000)) {
  return `${now}.${createHmac("sha256", secret).update(`${now}.${body}`).digest("hex")}`;
}

/** POST to the Orchestrator; returns its status and JSON (bigints as strings for the browser). */
export async function callOrchestrator(path: string, payload: unknown): Promise<{ status: number; body: unknown }> {
  const url = process.env.ORCHESTRATOR_URL;
  const secret = process.env.ORCHESTRATOR_SHARED_SECRET;
  if (!url || !secret) return { status: 503, body: { error: "NotConfigured", reason: "the backend isn't running: start it with npm run dev:stack -w @notslack/e2e" } };
  const body = toWire(payload);
  let res: Response;
  try {
    res = await fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json", [AUTH_HEADER]: signBody(secret, body) }, body, cache: "no-store" });
  } catch {
    return { status: 503, body: { error: "BackendDown", reason: "can't reach the notSlack backend" } };
  }
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = fromWire(text);
  } catch {
    parsed = { error: "BadResponse", reason: text.slice(0, 200) };
  }
  return { status: res.status, body: JSON.parse(JSON.stringify(parsed, (_, x) => (typeof x === "bigint" ? x.toString() : x))) };
}
