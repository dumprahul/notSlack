import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { AUTH_HEADER, fromWire, signBody, toWire } from "@notslack/shared";
import { Rejected, createOrchestratorServer, type Orchestrator } from "../src/index.ts";
import type { Portal } from "../src/portal.ts";

const secret = "s".repeat(40);
const calls: unknown[][] = [];
const fake = {
  requestPayment: async (actor: unknown, i: unknown) => (calls.push(["requestPayment", actor, i]), { fn: "pay", next: "needs one approver" }),
  approve: async () => { throw new Rejected("SelfApproval", "you can't approve your own request"); },
  pause: async () => { throw new Rejected("MissingRole", "needs the GUARDIAN role"); },
  overview: async (actor: unknown) => (calls.push(["overview", actor]), { paused: false, big: 10n ** 30n }),
} as unknown as Orchestrator;

async function withServer(fn: (url: string) => Promise<void>) {
  const s = createOrchestratorServer(fake, secret).listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  try {
    await fn(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
  } finally {
    s.closeAllConnections();
    s.close();
  }
}
const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
  const raw = toWire(body);
  const r = await fetch(url, { method: "POST", body: raw, headers: { "content-type": "application/json", ...headers } });
  return { status: r.status, body: fromWire<any>(await r.text()) };
};
const signed = (body: unknown) => ({ [AUTH_HEADER]: signBody(secret, toWire(body)) });

test("HMAC callers act as the Slack user they name; refusals carry the vault/policy code", { timeout: 10_000 }, async () => {
  await withServer(async (url) => {
    const body = { actor: { kind: "slack", teamId: "T1", userId: "U1" }, to: "Acme", token: "USDC", amount: "400" };
    const ok = await post(`${url}/v1/requestPayment`, body, signed(body));
    assert.equal(ok.status, 200);
    assert.deepEqual(calls.at(-1), ["requestPayment", body.actor, { to: "Acme", token: "USDC", amount: "400" }]);

    const ap = { actor: body.actor, requestId: "6f1d3a52-6b0b-4b8e-9d0e-0a8c4b1f2e3d" };
    const no = await post(`${url}/v1/approve`, ap, signed(ap));
    assert.deepEqual([no.status, no.body.error], [422, "SelfApproval"]);

    assert.equal((await post(`${url}/v1/requestPayment`, body)).status, 401); // no signature
    assert.equal((await post(`${url}/v1/requestPayment`, body, signed({ ...body, amount: "4000" }))).status, 401); // tampered
    const bad = { ...body, amount: "four hundred" };
    assert.equal((await post(`${url}/v1/requestPayment`, bad, signed(bad))).status, 400);
  });
});

test("agents authenticate by API key, can't pick their actor, and only reach agent actions", { timeout: 10_000 }, async () => {
  await withServer(async (url) => {
    const key = { authorization: `Bearer ${"k".repeat(32)}` };
    const ov = await post(`${url}/v1/overview`, { actor: { kind: "owner", businessId: "x" } }, key);
    assert.equal(ov.status, 200);
    assert.equal(ov.body.big, 10n ** 30n); // bigint survives the wire
    assert.deepEqual(calls.at(-1), ["overview", { kind: "agent", apiKey: "k".repeat(32) }]);
    assert.equal((await post(`${url}/v1/approve`, { requestId: "6f1d3a52-6b0b-4b8e-9d0e-0a8c4b1f2e3d" }, key)).status, 403);
    // veto / pause are agent tools (Risk Agent); the orchestrator's role check refuses an agent without the role
    const p = await post(`${url}/v1/pause`, {}, key);
    assert.deepEqual([p.status, p.body.error], [422, "MissingRole"]);
    assert.equal((await post(`${url}/v1/ownerRequest`, { fn: "unpause", args: [] }, key)).status, 403);
    assert.equal((await post(`${url}/v1/timeLockChange`, { seconds: "86400" }, key)).status, 403);
  });
});

// ---------------------------------------------------------------- Slack: bind / link / reads / owner actions
const slackCalls: unknown[][] = [];
const fakePortal = {
  slackBind: async (code: string, teamId: string) => {
    slackCalls.push(["bind", code, teamId]);
    if (code !== "NS-GOOD-CODE") throw new Rejected("BadCode", "that code is unknown, already used or expired");
    return { businessId: "b1", slug: "acme" };
  },
  slackPeople: async (teamId: string) => (slackCalls.push(["people", teamId]), { people: [] }),
  slackLink: async (teamId: string, u: string, email: string) => (slackCalls.push(["link", teamId, u, email]), { linked: { kind: "member" } }),
  slackFeed: async () => ({ transactions: [], activity: [] }),
  slackRead: async (teamId: string, userId: string, what: string) => (slackCalls.push(["read", teamId, userId, what]), [{ id: "r1" }]),
  slackOwner: async (teamId: string, userId: string, i: unknown) => (slackCalls.push(["owner", teamId, userId, i]), { hash: "0xabc" }),
} as unknown as Portal;
async function withSlackServer(fn: (url: string) => Promise<void>) {
  const s = createOrchestratorServer(fake, secret, fakePortal).listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  try {
    await fn(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
  } finally {
    s.closeAllConnections();
    s.close();
  }
}

test("/slack/* is HMAC only; a bad code is a plain 422", { timeout: 10_000 }, async () => {
  await withSlackServer(async (url) => {
    const bind = { code: "NS-GOOD-CODE", teamId: "T1" };
    assert.equal((await post(`${url}/slack/bind`, bind)).status, 401, "unsigned is refused");
    const ok = await post(`${url}/slack/bind`, bind, signed(bind));
    assert.equal(ok.status, 200);
    assert.equal(ok.body.slug, "acme");
    const bad = { code: "NS-NOPE-NOPE", teamId: "T1" };
    const r = await post(`${url}/slack/bind`, bad, signed(bad));
    assert.equal(r.status, 422);
    assert.equal(r.body.error, "BadCode");
    const link = { teamId: "T1", slackUserId: "U1", email: "ooviya@example.com" };
    assert.equal((await post(`${url}/slack/link`, link, signed(link))).status, 200);
    const notEmail = { teamId: "T1", slackUserId: "U1", email: "nope" };
    assert.equal((await post(`${url}/slack/link`, notEmail, signed(notEmail))).status, 400);
  });
});

test("Slack members read through /v1; agents can't; owner actions name the Slack user", { timeout: 10_000 }, async () => {
  await withSlackServer(async (url) => {
    const read = { actor: { kind: "slack", teamId: "T1", userId: "U1" } };
    const r = await post(`${url}/v1/requests`, read, signed(read));
    assert.deepEqual(r.body, [{ id: "r1" }]);
    assert.deepEqual(slackCalls.at(-1), ["read", "T1", "U1", "requests"]);
    const agent = await post(`${url}/v1/requests`, {}, { authorization: "Bearer nsk_" + "a".repeat(40) });
    assert.equal(agent.status, 403, "agents don't get Slack reads");
    const act = { actor: { kind: "slack", teamId: "T1", userId: "U9" }, op: "release", requestId: "11111111-1111-4111-8111-111111111111" };
    const o = await post(`${url}/v1/ownerAction`, act, signed(act));
    assert.equal(o.body.hash, "0xabc");
    assert.deepEqual(slackCalls.at(-1), ["owner", "T1", "U9", { op: "release", requestId: "11111111-1111-4111-8111-111111111111" }]);
  });
});
