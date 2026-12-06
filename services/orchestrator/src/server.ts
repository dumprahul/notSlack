// HTTP front of the Orchestrator. POST /v1/<action>, JSON (bigint-safe wire format).
//   internal callers (Slack app, owner portal): HMAC header, body = { actor, ...input }
//   agents (MCP server / API): `authorization: Bearer <apiKey>`, actor is always that agent, only the spec §13.3 tools
// A refusal is 422 { error: <vault or policy code>, reason: <plain words> } so Slack/MCP can show the vault's reason.
import { createServer, type Server } from "node:http";
import { z } from "zod";
import { AUTH_HEADER, fromWire, toWire, verifyBody } from "@notslack/shared";
import { Rejected } from "./errors.ts";
import { describe, type Actor, type Orchestrator, type OwnerFn } from "./orchestrator.ts";
import type { Portal, PortalUser } from "./portal.ts";

const str = z.string().min(1).max(200);
const amount = z.string().regex(/^[\d,]+(\.\d+)?$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const ActorSchema = z.union([
  z.object({ kind: z.literal("slack"), teamId: str, userId: str }),
  z.object({ kind: z.literal("owner"), businessId: z.string().uuid() }),
  z.object({ kind: z.literal("privy"), businessId: z.string().uuid(), userId: str, email: z.string().email().optional() }),
]);

// ------------------------------------------------------------ portal (POST /portal/<action>, HMAC, body { user, ...input })
const UserSchema = z.object({
  userId: str,
  email: z.string().email().optional(),
  wallet: z.object({ id: str, address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }).optional(),
  jwt: z.string().min(20).max(4000).optional(),
});
const bid = z.string().uuid();
const num = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]);
const policyUnits = z.object({
  enabled: z.boolean(),
  fastCap: num, dailyLimit: num, agentCap: num, agentDailyLimit: num, autoCap: num, autoDailyLimit: num,
  swapCap: num, dailySwapLimit: num, agentSwapCap: num, agentDailySwapLimit: num,
});
const token = z.enum(["USDC", "OpenUSD", "ETH"]);
const PortalConfigSchema = z.object({
  name: z.string().min(1).max(80),
  slug: z.string().min(3).max(32),
  timeLockSec: z.number().int(),
  tokens: z.object({ USDC: policyUnits.optional(), OpenUSD: policyUnits.optional(), ETH: policyUnits.optional() }),
  suppliers: z.array(z.object({ name: str, address: z.string(), autoPay: z.boolean(), monthlyCap: z.number().optional(), token: token.optional() })).max(50),
  autoPayEnabled: z.boolean(),
  pools: z.record(z.string(), z.object({ staff: z.boolean(), agent: z.boolean() })),
  maxSlippageBps: z.number().int(),
  maxAgentSwapsPerDay: z.number().int(),
  members: z.array(z.object({ name: str, email: z.string().max(200), roles: z.array(z.string()).max(6) })).max(30),
  agents: z.array(z.object({ name: str, type: z.enum(["worker", "watchdog"]), canRequest: z.boolean().optional(), canAutoPay: z.boolean().optional(), canSwap: z.boolean().optional() })).max(10),
  recovery: z.string().max(200).optional(),
  broadcaster: z.enum(["notslack", "dedicated"]).optional(),
});
const PORTAL = {
  session: z.object({}),
  onboard: z.object({ config: PortalConfigSchema }),
  onboardStatus: z.object({ businessId: bid, takeKeys: z.boolean().optional() }),
  requests: z.object({ businessId: bid }),
  team: z.object({ businessId: bid }),
  activity: z.object({ businessId: bid }),
  transactions: z.object({ businessId: bid }),
  policies: z.object({ businessId: bid }),
  ownerChange: z.object({
    businessId: bid,
    change: z.union([
      z.object({ op: z.literal("setTokenPolicy"), token, policy: policyUnits, reason: z.string().max(500).optional() }),
      z.object({ op: z.literal("unpause"), reason: z.string().max(500).optional() }),
      z.object({ op: z.literal("setRecipient"), address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), ok: z.boolean(), name: z.string().min(1).max(80).optional(), reason: z.string().max(500).optional() }),
      z.object({ op: z.literal("setSwapParams"), maxSlippageBps: z.number().int().min(0).max(1000), maxAgentSwapsPerDay: z.number().int().min(0).max(255), reason: z.string().max(500).optional() }),
    ]),
  }),
  ownerRelease: z.object({ businessId: bid, requestId: z.string().uuid() }),
  ownerCancel: z.object({ businessId: bid, requestId: z.string().uuid() }),
  ownerTimeLock: z.object({ businessId: bid, seconds: z.union([z.string().regex(/^\d{1,10}$/), z.number().int().positive()]).transform((x) => BigInt(x)), reason: z.string().max(500).optional() }),
  faucet: z.object({ businessId: bid }),
  updateTeam: z.object({ businessId: bid, members: z.array(z.object({ name: str, email: z.string().max(200), roles: z.array(z.string()).max(6) })).max(30), agents: z.array(z.object({ name: str, type: z.enum(["worker", "watchdog"]), canRequest: z.boolean().optional(), canAutoPay: z.boolean().optional(), canSwap: z.boolean().optional() })).max(10) }),
  revoke: z.object({ businessId: bid, kind: z.enum(["member", "agent"]), id: z.string().uuid() }),
  rotateAgentKey: z.object({ businessId: bid, id: z.string().uuid() }),
  slackConnectCode: z.object({ businessId: bid }),
  slackDisconnect: z.object({ businessId: bid }),
} as const;
type PortalAction = keyof typeof PORTAL;

function runPortal(p: Portal, action: PortalAction, u: PortalUser, i: any) {
  switch (action) {
    case "session": return p.session(u);
    case "onboard": return p.onboard(u, i.config);
    case "onboardStatus": return p.onboardStatus(u, i.businessId, i.takeKeys ?? true);
    case "requests": return p.requests(u, i.businessId);
    case "team": return p.team(u, i.businessId);
    case "activity": return p.activity(u, i.businessId);
    case "transactions": return p.transactions(u, i.businessId);
    case "policies": return p.policies(u, i.businessId);
    case "ownerChange": return p.ownerChange(u, i.businessId, i.change);
    case "ownerRelease": return p.ownerRelease(u, i.businessId, i.requestId);
    case "ownerCancel": return p.ownerCancel(u, i.businessId, i.requestId);
    case "ownerTimeLock": return p.ownerTimeLock(u, i.businessId, i.seconds, i.reason);
    case "faucet": return p.faucet(u, i.businessId);
    case "updateTeam": return p.updateTeam(u, i.businessId, { members: i.members, agents: i.agents });
    case "revoke": return p.revoke(u, i.businessId, i.kind, i.id);
    case "rotateAgentKey": return p.rotateAgentKey(u, i.businessId, i.id);
    case "slackConnectCode": return p.slackConnectCode(u, i.businessId);
    case "slackDisconnect": return p.slackDisconnect(u, i.businessId);
  }
}

const INPUT = {
  requestPayment: z.object({ to: str, token: str, amount, ref: str.optional(), reason: z.string().max(500).optional(), idempotencyKey: str.optional() }),
  autoPay: z.object({ to: str, token: str, amount, invoice: str, idempotencyKey: str.optional() }),
  swap: z.object({ tokenIn: str, tokenOut: str, amountIn: amount, reason: z.string().max(500).optional(), idempotencyKey: str.optional() }),
  approve: z.object({ requestId: z.string().uuid() }),
  reject: z.object({ requestId: z.string().uuid(), reason: z.string().max(500).optional() }),
  veto: z.object({ requestId: z.string().uuid(), reason: z.string().max(500).optional() }),
  pause: z.object({ reason: z.string().max(500).optional() }),
  ownerRequest: z.object({ fn: z.enum(["setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setSwapParams", "unpause"]), args: z.array(z.unknown()), reason: z.string().max(500).optional() }),
  trackOwnerTx: z.object({ requestId: z.string().uuid(), hash }),
  releaseTx: z.object({ requestId: z.string().uuid() }),
  ownerCancelTx: z.object({ requestId: z.string().uuid() }),
  timeLockChange: z.object({ seconds: z.union([z.bigint(), z.string().regex(/^\d{1,10}$/).transform(BigInt), z.number().int().positive().transform(BigInt)]), reason: z.string().max(500).optional() }),
  timeLockSubmit: z.object({ requestId: z.string().uuid(), signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) }),
  overview: z.object({}),
  // Slack reads (members) and owner actions (the Slack user linked as the owner; signed with the portal session signer)
  requests: z.object({}),
  team: z.object({}),
  activity: z.object({}),
  transactions: z.object({}),
  policies: z.object({}),
  ownerAction: z.object({
    op: z.enum(["change", "release", "cancel", "timeLock"]),
    change: z
      .union([
        z.object({ op: z.literal("setTokenPolicy"), token, policy: policyUnits, reason: z.string().max(500).optional() }),
        z.object({ op: z.literal("unpause"), reason: z.string().max(500).optional() }),
        z.object({ op: z.literal("setRecipient"), address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), ok: z.boolean(), name: z.string().min(1).max(80).optional(), reason: z.string().max(500).optional() }),
        z.object({ op: z.literal("setSwapParams"), maxSlippageBps: z.number().int().min(0).max(1000), maxAgentSwapsPerDay: z.number().int().min(0).max(255), reason: z.string().max(500).optional() }),
      ])
      .optional(),
    requestId: z.string().uuid().optional(),
    seconds: z.union([z.string().regex(/^\d{1,10}$/), z.number().int().positive()]).transform((x) => BigInt(x)).optional(),
    reason: z.string().max(500).optional(),
  }),
} as const;
const SLACK = {
  bind: z.object({ code: str, teamId: str, teamName: z.string().max(200).optional() }),
  people: z.object({ teamId: str }),
  link: z.object({ teamId: str, slackUserId: str, email: z.string().email().max(200) }),
  feed: z.object({ teamId: str }),
} as const;
type SlackAction = keyof typeof SLACK;
type Action = keyof typeof INPUT;
/** Spec §13.3 MCP tools. The principal's roles still decide: veto needs VETOER, pause GUARDIAN (Risk Agent). */
const AGENT_ACTIONS = new Set<Action>(["requestPayment", "autoPay", "swap", "veto", "pause", "overview"]);

async function run(o: Orchestrator, action: Action, actor: Actor, i: any, portal?: Portal) {
  const out = await runRaw(o, action, actor, i, portal);
  // the raw row has base-unit amounts and addresses: add the human version for cards (Slack) and agents
  if (out && typeof out === "object" && "request" in out && (out as any).request?.fn && (out as any).request.business_id) return { ...out, view: describe((out as any).request) };
  return out;
}
function runRaw(o: Orchestrator, action: Action, actor: Actor, i: any, portal?: Portal): Promise<unknown> | unknown {
  switch (action) {
    case "requestPayment": return o.requestPayment(actor, i);
    case "autoPay": return o.autoPay(actor, i);
    case "swap": return o.swap(actor, i);
    case "approve": return o.approve(actor, i.requestId);
    case "reject": return o.reject(actor, i.requestId, i.reason);
    case "veto": return o.veto(actor, i.requestId, i.reason);
    case "pause": return o.pause(actor, i.reason);
    case "ownerRequest": return o.ownerRequest(actor, i.fn as OwnerFn, i.args as any, i.reason);
    case "trackOwnerTx": return o.trackOwnerTx(actor, i.requestId, i.hash);
    case "releaseTx": return o.releaseTx(actor, i.requestId);
    case "ownerCancelTx": return o.ownerCancelTx(actor, i.requestId);
    case "timeLockChange": return o.timeLockChange(actor, i.seconds, i.reason);
    case "timeLockSubmit": return o.timeLockSubmit(actor, i.requestId, i.signature);
    case "overview": return o.overview(actor);
    case "requests":
    case "team":
    case "activity":
    case "transactions":
    case "policies": {
      if (actor.kind !== "slack" || !portal) throw new Rejected("NotSupported", `${action} is a Slack read`);
      return portal.slackRead(actor.teamId, actor.userId, action);
    }
    case "ownerAction": {
      if (actor.kind !== "slack" || !portal) throw new Rejected("NotSupported", "owner actions through the API are for the Slack app");
      const base = { reason: i.reason as string | undefined };
      if (i.op === "change") {
        if (!i.change) throw new Rejected("BadRequest", "change is missing");
        return portal.slackOwner(actor.teamId, actor.userId, { op: "change", change: i.change });
      }
      if (i.op === "timeLock") {
        if (!i.seconds) throw new Rejected("BadRequest", "seconds is missing");
        return portal.slackOwner(actor.teamId, actor.userId, { op: "timeLock", seconds: i.seconds, ...base });
      }
      if (!i.requestId) throw new Rejected("BadRequest", "requestId is missing");
      return portal.slackOwner(actor.teamId, actor.userId, { op: i.op, requestId: i.requestId });
    }
  }
}

export function createOrchestratorServer(o: Orchestrator, secret: string, portal?: Portal): Server {
  if (!secret || secret.length < 32) throw new Error("ORCHESTRATOR_SHARED_SECRET must be at least 32 chars");
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(toWire(body));
    };
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
    const pm = req.method === "POST" && /^\/portal\/([A-Za-z]+)$/.exec(req.url ?? "");
    if (pm) return handlePortal(pm[1] as PortalAction);
    const sm = req.method === "POST" && /^\/slack\/([A-Za-z]+)$/.exec(req.url ?? "");
    if (sm) return handleSlack(sm[1] as SlackAction);
    const m = req.method === "POST" && /^\/v1\/([A-Za-z]+)$/.exec(req.url ?? "");
    const action = m && (m[1] as Action);
    if (!action || !(action in INPUT)) return send(404, { error: "not found" });

    async function handlePortal(action: PortalAction) {
      if (!portal || !(action in PORTAL)) return send(404, { error: "not found" });
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 131_072) return send(413, { error: "too large" });
      }
      if (!verifyBody(secret, body, req.headers[AUTH_HEADER] as string | undefined)) return send(401, { error: "unauthorized" });
      let user: PortalUser, input: unknown;
      try {
        const { user: u, ...rest } = fromWire<{ user: unknown }>(body);
        user = UserSchema.parse(u) as PortalUser;
        input = rest;
      } catch {
        return send(400, { error: "bad request" });
      }
      const parsed = PORTAL[action].safeParse(input);
      if (!parsed.success) return send(400, { error: "bad request", issues: parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`) });
      try {
        return send(200, await runPortal(portal, action, user, parsed.data));
      } catch (e) {
        if (e instanceof Rejected) return send(422, { error: e.code, reason: e.message });
        console.error(`portal ${action} failed:`, (e as Error).message);
        return send(500, { error: "internal", reason: (e as Error).message.slice(0, 300) });
      }
    }

    async function handleSlack(action: SlackAction) {
      if (!portal || !(action in SLACK)) return send(404, { error: "not found" });
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 65_536) return send(413, { error: "too large" });
      }
      if (!verifyBody(secret, body, req.headers[AUTH_HEADER] as string | undefined)) return send(401, { error: "unauthorized" });
      let input: any;
      try {
        input = SLACK[action].parse(fromWire(body));
      } catch {
        return send(400, { error: "bad request" });
      }
      try {
        switch (action) {
          case "bind": return send(200, await portal.slackBind(input.code, input.teamId, input.teamName));
          case "people": return send(200, await portal.slackPeople(input.teamId));
          case "link": return send(200, await portal.slackLink(input.teamId, input.slackUserId, input.email));
          case "feed": return send(200, await portal.slackFeed(input.teamId));
        }
      } catch (e) {
        if (e instanceof Rejected) return send(422, { error: e.code, reason: e.message });
        console.error(`slack ${action} failed:`, (e as Error).message);
        return send(500, { error: "internal" });
      }
    }

    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 65_536) return send(413, { error: "too large" });
    }

    let actor: Actor;
    let input: unknown;
    const bearer = /^Bearer (\S{16,200})$/.exec(req.headers.authorization ?? "")?.[1];
    try {
      if (bearer) {
        if (!AGENT_ACTIONS.has(action)) return send(403, { error: "forbidden" });
        actor = { kind: "agent", apiKey: bearer };
        input = body ? fromWire(body) : {};
      } else {
        if (!verifyBody(secret, body, req.headers[AUTH_HEADER] as string | undefined)) return send(401, { error: "unauthorized" });
        const parsed = fromWire<{ actor: unknown }>(body);
        actor = ActorSchema.parse(parsed.actor) as Actor;
        const { actor: _, ...rest } = parsed;
        input = rest;
      }
    } catch {
      return send(400, { error: "bad request" });
    }
    const parsed = INPUT[action].safeParse(input);
    if (!parsed.success) return send(400, { error: "bad request", issues: parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`) });

    try {
      return send(200, await run(o, action, actor, parsed.data, portal));
    } catch (e) {
      if (e instanceof Rejected) {
        try {
          await o.noteRefusal?.(actor, action, parsed.data as Record<string, unknown>, e.code, e.message);
        } catch {
          // logging a refusal never changes the answer
        }
        return send(422, { error: e.code, reason: e.message });
      }
      console.error(`orchestrator ${action} failed:`, (e as Error).message);
      return send(500, { error: "internal", reason: (e as Error).message.slice(0, 300) }); // same as the portal path: the callers are our own apps
    }
  });
}
