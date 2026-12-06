// The portal's backend-for-frontend. The browser sends its Privy access token; we verify it here, look up the
// user's email and embedded wallet, and call the Orchestrator over HMAC as { kind: "privy", userId, email }.
// The raw token is forwarded only for owner actions and onboarding, where the Orchestrator uses it to have Privy
// sign with the owner's embedded wallet.
import type { NextRequest } from "next/server";
import { callOrchestrator } from "../../../lib/server/orchestrator";
import { userFromToken } from "../../../lib/server/privy";

/** Portal API (POST /portal/<action>, body { user, ...input }). */
const PORTAL = new Set(["session", "onboard", "onboardStatus", "requests", "team", "activity", "transactions", "policies", "ownerChange", "ownerRelease", "ownerCancel", "ownerTimeLock", "faucet", "updateTeam", "revoke", "rotateAgentKey", "slackConnectCode", "slackDisconnect"]);
/** These need the user's JWT: Privy signs with their embedded wallet. */
const NEEDS_JWT = new Set(["onboard", "updateTeam", "ownerChange", "ownerRelease", "ownerCancel", "ownerTimeLock"]);
/** Staff actions (POST /v1/<action>, body { actor, ...input }); the member's roles decide. */
const STAFF = new Set(["overview", "requestPayment", "swap", "approve", "reject", "veto", "pause"]);

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (!PORTAL.has(action) && !STAFF.has(action)) return Response.json({ error: "NotFound" }, { status: 404 });

  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  const user = token ? await userFromToken(token) : undefined;
  if (!token || !user) return Response.json({ error: "Unauthorized", reason: "sign in again" }, { status: 401 });

  let input: Record<string, unknown>;
  try {
    input = (await req.json()) as Record<string, unknown>;
  } catch {
    input = {};
  }
  delete input.user;
  delete input.actor;
  delete input.__retried;

  const r = PORTAL.has(action)
    ? await callOrchestrator(`/portal/${action}`, { ...input, user: { ...user, ...(NEEDS_JWT.has(action) ? { jwt: token } : {}) } })
    : await (async () => {
        const { businessId, ...rest } = input;
        if (typeof businessId !== "string") return { status: 400, body: { error: "BadRequest", reason: "businessId missing" } };
        return callOrchestrator(`/v1/${action}`, { ...rest, actor: { kind: "privy", businessId, userId: user.userId, ...(user.email ? { email: user.email } : {}) } });
      })();
  return Response.json(r.body, { status: r.status });
}
