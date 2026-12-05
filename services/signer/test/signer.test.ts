import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createPublicClient, http } from "viem";
import { CHAIN } from "@notslack/blox";
import * as db from "@notslack/db";
import { AUTH_HEADER, signBody, toWire } from "@notslack/shared";
import { Intent, requiredRoles } from "../src/intents.ts";
import { LocalEnvBackend, RoutingBackend, PrivyBackend } from "../src/backend.ts";
import { createSigner, IntentRejected } from "../src/service.ts";
import { createSignerServer } from "../src/server.ts";

const sql = db.connect(process.env.DATABASE_URL_TEST ?? "postgres://localhost/notslack_test");
const GOV = "0x00000000000000000000000000000000000000a1";
const VAULT = "0x00000000000000000000000000000000000000b2";
const pkAgent = generatePrivateKey(), pkApprover = generatePrivateKey();
const env = { SIGNER_KEY_AGENT: pkAgent, SIGNER_KEY_APPROVER: pkApprover };
const backend = new RoutingBackend({ local: new LocalEnvBackend(env), privy: new PrivyBackend() });
// no RPC needed: every case below is rejected before touching the chain
const signer = createSigner({ sql, client: createPublicClient({ chain: CHAIN, transport: http("http://127.0.0.1:9") }), backend });

before(async () => {
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.migrate(sql);
  const b = await db.upsertBusiness(sql, { slug: "t", ownerWallet: GOV, factory: GOV, gov: GOV, vault: VAULT });
  await db.upsertAgent(sql, { businessId: b.id, name: "Invoice Bot", signerRef: "local:AGENT", address: privateKeyToAccount(pkAgent).address, roles: ["AI_AGENT"] });
  await db.upsertMember(sql, { businessId: b.id, slackUserId: "U_P", signerRef: "local:APPROVER", address: privateKeyToAccount(pkApprover).address, roles: ["FAST_APPROVER"] });
});
after(() => sql.end());

const pay = { requestKey: "0x" + "11".repeat(32), token: VAULT, to: VAULT, amount: 1n, ref: "0x" + "22".repeat(32), deadline: 9n };

test("intents are typed: no calldata, no unknown functions, no raw digests", () => {
  assert.ok(Intent.safeParse({ kind: "approve", gov: GOV, signer: "local:APPROVER", txId: 5n }).success);
  assert.ok(!Intent.safeParse({ kind: "approve", gov: GOV, signer: "local:APPROVER", txId: 5 }).success, "txId must be bigint");
  assert.ok(!Intent.safeParse({ kind: "one_sig", gov: GOV, signer: "local:AGENT", fn: "pay", args: pay }).success, "pay is never one-sig");
  assert.ok(!Intent.safeParse({ kind: "request", gov: GOV, signer: "local:X", fn: "setRecipient", args: {} }).success, "setters are passkey-only");
  assert.ok(!Intent.safeParse({ kind: "sign_digest", gov: GOV, signer: "local:X", digest: "0x00" }).success);
  assert.ok(!Intent.safeParse({ kind: "one_sig", gov: GOV, signer: "local:AGENT", fn: "pause", args: { data: "0x" } }).success, "no extra args");
  assert.ok(!Intent.safeParse({ kind: "approve", gov: "0x12", signer: "local:A", txId: 1n }).success);
  assert.deepEqual(requiredRoles({ kind: "one_sig", gov: GOV, signer: "local:A", fn: "pause", args: {} } as any), ["GUARDIAN"]);
});

test("rejects unknown business, wrong role, unknown key, unconfigured Privy", async () => {
  await assert.rejects(signer.handle({ kind: "approve", gov: "0x" + "cc".repeat(20), signer: "local:APPROVER", txId: 1n }), IntentRejected);
  await assert.rejects(signer.handle({ kind: "approve", gov: GOV, signer: "local:AGENT", txId: 1n }), /lacks FAST_APPROVER/);
  await assert.rejects(signer.handle({ kind: "one_sig", gov: GOV, signer: "local:APPROVER", fn: "agentAutoPay", args: pay }), /lacks AI_AGENT/);
  await assert.rejects(signer.handle({ kind: "one_sig", gov: GOV, signer: "local:AGENT", fn: "pause", args: {} }), /lacks GUARDIAN/);
  await assert.rejects(signer.handle({ kind: "approve", gov: GOV, signer: "local:NOBODY", txId: 1n }), /no key/);
  await assert.rejects(signer.handle({ kind: "approve", gov: GOV, signer: "privy:w1", txId: 1n }), /Privy backend not configured/);
});

test("revoked principals can't sign", async () => {
  const [b] = await sql`SELECT id FROM business WHERE slug = 't'`;
  const p = await db.principalByAddress(sql, b.id, privateKeyToAccount(pkApprover).address);
  await db.revokePrincipal(sql, "member", p!.id);
  await assert.rejects(signer.handle({ kind: "approve", gov: GOV, signer: "local:APPROVER", txId: 1n }), /not an active member/);
});

test("HTTP: 401 without valid HMAC, 422 on rejected intent, short secrets refused", async () => {
  assert.throws(() => createSignerServer(signer, "short"));
  const secret = "x".repeat(32);
  const server = createSignerServer(signer, secret).listen(0);
  await new Promise((r) => server.once("listening", r));
  try {
  const url = `http://127.0.0.1:${(server.address() as any).port}/sign`;
  const body = toWire({ kind: "approve", gov: GOV, signer: "local:AGENT", txId: 1n });
  assert.equal((await fetch(url, { method: "POST", body })).status, 401);
  assert.equal((await fetch(url, { method: "POST", body, headers: { [AUTH_HEADER]: signBody("y".repeat(32), body) } })).status, 401);
  const r = await fetch(url, { method: "POST", body, headers: { [AUTH_HEADER]: signBody(secret, body) } });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /lacks FAST_APPROVER/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
