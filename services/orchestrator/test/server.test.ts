import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { AUTH_HEADER, fromWire, signBody, toWire } from "@notslack/shared";
import { Rejected, createOrchestratorServer, type Orchestrator } from "../src/index.ts";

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
