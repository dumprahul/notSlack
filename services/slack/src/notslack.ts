import { createHmac } from "node:crypto";

export type Actor = { kind: "slack"; teamId: string; userId: string };

/** An error from the backend. `status` 422 is a normal refusal (show `message`, which is the plain-language reason). */
export class NsError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

/** POST a JSON body to the orchestrator, signed with HMAC-SHA256 (60 s clock skew). Never logs the secret or the mac. */
async function signedPost<T>(path: string, payload: object): Promise<T> {
  const url = process.env.ORCHESTRATOR_URL?.replace(/\/+$/, "");
  const secret = process.env.ORCHESTRATOR_SHARED_SECRET;
  if (!url || !secret) throw new Error("ORCHESTRATOR_URL / ORCHESTRATOR_SHARED_SECRET not set");

  const body = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const mac = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");

  const res = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-notslack-auth": `${ts}.${mac}` },
    body,
    signal: AbortSignal.timeout(20_000), // never let a dead tunnel hang a Slack command
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new NsError(`orchestrator answered ${res.status} (not JSON)`, res.status, "BadResponse");
  }
  if (!res.ok) throw new NsError(json.reason ?? json.error ?? `HTTP ${res.status}`, res.status, json.error as string);
  return json as T;
}

/**
 * Acts as a Slack user: POST /v1/<action> with { actor, ...input }.
 * The backend finds the business by teamId, the person by userId, and enforces their on-chain roles.
 */
export function ns<T>(action: string, actor: Actor, input: object = {}): Promise<T> {
  return signedPost<T>(`/v1/${action}`, { actor, ...input });
}

/** The Slack app's own setup calls (no acting user): POST /slack/<action>. bind | people | link | feed. */
export function nsSlack<T>(action: "bind" | "people" | "link" | "feed", input: object): Promise<T> {
  return signedPost<T>(`/slack/${action}`, input);
}

/** Acts as an AI agent: POST /v1/<action> with `Authorization: Bearer <the agent's API key>`. The key is never logged. */
export async function agentCall<T>(apiKey: string, action: string, input: object = {}): Promise<T> {
  const url = process.env.ORCHESTRATOR_URL?.replace(/\/+$/, "");
  if (!url) throw new Error("ORCHESTRATOR_URL not set");
  const res = await fetch(`${url}/v1/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new NsError(`orchestrator answered ${res.status} (not JSON)`, res.status, "BadResponse");
  }
  if (!res.ok) throw new NsError(json.reason ?? json.error ?? `HTTP ${res.status}`, res.status, json.error as string);
  return json as T;
}
