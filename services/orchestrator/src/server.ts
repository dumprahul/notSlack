// HTTP front of the Orchestrator. POST /v1/<action>, JSON (bigint-safe wire format).
//   internal callers (Slack app, owner portal): HMAC header, body = { actor, ...input }
//   agents (MCP server / API): `authorization: Bearer <apiKey>`, actor is always that agent, only the spec §13.3 tools
// A refusal is 422 { error: <vault or policy code>, reason: <plain words> } so Slack/MCP can show the vault's reason.
import { createServer, type Server } from "node:http";
import { z } from "zod";
import { AUTH_HEADER, fromWire, toWire, verifyBody } from "@notslack/shared";
import { Rejected } from "./errors.ts";
import type { Actor, Orchestrator, OwnerFn } from "./orchestrator.ts";

const str = z.string().min(1).max(200);
const amount = z.string().regex(/^[\d,]+(\.\d+)?$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const ActorSchema = z.union([
  z.object({ kind: z.literal("slack"), teamId: str, userId: str }),
  z.object({ kind: z.literal("owner"), businessId: z.string().uuid() }),
]);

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
} as const;
type Action = keyof typeof INPUT;
/** Spec §13.3 MCP tools. The principal's roles still decide: veto needs VETOER, pause GUARDIAN (Risk Agent). */
const AGENT_ACTIONS = new Set<Action>(["requestPayment", "autoPay", "swap", "veto", "pause", "overview"]);

function run(o: Orchestrator, action: Action, actor: Actor, i: any) {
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
  }
}

export function createOrchestratorServer(o: Orchestrator, secret: string): Server {
  if (!secret || secret.length < 32) throw new Error("ORCHESTRATOR_SHARED_SECRET must be at least 32 chars");
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(toWire(body));
    };
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
    const m = req.method === "POST" && /^\/v1\/([A-Za-z]+)$/.exec(req.url ?? "");
    const action = m && (m[1] as Action);
    if (!action || !(action in INPUT)) return send(404, { error: "not found" });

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
      return send(200, await run(o, action, actor, parsed.data));
    } catch (e) {
      if (e instanceof Rejected) return send(422, { error: e.code, reason: e.message });
      console.error(`orchestrator ${action} failed:`, (e as Error).message);
      return send(500, { error: "internal" });
    }
  });
}
