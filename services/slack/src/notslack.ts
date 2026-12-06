import { createHmac } from "node:crypto";

export type Actor = { kind: "slack"; teamId: string; userId: string };

/**
 * The only function that talks to the notSlack orchestrator.
 * Signs every request with HMAC-SHA256. Clock skew tolerance: 60 s.
 * Never log the secret or the mac.
 */
export async function ns<T>(
  action: string,
  actor: Actor,
  input: object = {}
): Promise<T> {
  const url = process.env.ORCHESTRATOR_URL;
  const secret = process.env.ORCHESTRATOR_SHARED_SECRET;
  if (!url || !secret)
    throw new Error("ORCHESTRATOR_URL / ORCHESTRATOR_SHARED_SECRET not set");

  const body = JSON.stringify({ actor, ...input });
  const ts = Math.floor(Date.now() / 1000);
  const mac = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");

  const res = await fetch(`${url}/v1/${action}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-notslack-auth": `${ts}.${mac}`,
    },
    body,
  });

  const json = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(json.reason ?? json.error), {
      status: res.status,
      code: json.error as string,
    });
  return json as T;
}
