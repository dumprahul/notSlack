// Runs against a throwaway schema in DATABASE_URL_TEST (default postgres://localhost/notslack_test).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import * as db from "../src/index.ts";

const sql = db.connect(process.env.DATABASE_URL_TEST ?? "postgres://localhost/notslack_test");
before(async () => {
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  assert.deepEqual(await db.migrate(sql), ["001_init.sql", "002_suppliers_and_swaps.sql"]);
  assert.deepEqual(await db.migrate(sql), [], "migrations are idempotent");
});
after(() => sql.end());

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

test("business, identity, request lifecycle, audit", async () => {
  const b = await db.upsertBusiness(sql, { slug: "nimbus-labs", ownerWallet: A(1).toUpperCase().replace("0X", "0x"), factory: A(2), gov: A(3), vault: A(4), slackTeamId: "T1" });
  assert.equal(b.owner_wallet, A(1), "addresses stored lowercase");
  assert.equal((await db.businessByGov(sql, A(3)))!.id, b.id);
  assert.equal((await db.businessBySlack(sql, "T1"))!.slug, "nimbus-labs");

  await db.upsertMember(sql, { businessId: b.id, slackUserId: "U_PRIYA", displayName: "Priya", signerRef: "local:APPROVER", address: A(11), roles: ["FAST_APPROVER", "VETOER"] });
  await db.upsertMember(sql, { businessId: b.id, slackUserId: "U_SARAH", signerRef: "local:REQUESTER", address: A(10), roles: ["REQUESTER", "VETOER"] });
  await db.upsertAgent(sql, { businessId: b.id, name: "Invoice Bot", signerRef: "local:AGENT", address: A(12), roles: ["AI_AGENT"], apiKeyHash: db.hashApiKey("sk-test") });
  assert.equal((await db.principalBySlack(sql, b.id, "U_PRIYA"))!.address, A(11));
  assert.equal((await db.agentByApiKey(sql, "sk-test"))!.name, "Invoice Bot");
  assert.equal(await db.agentByApiKey(sql, "wrong"), undefined);
  assert.equal((await db.principalByAddress(sql, b.id, A(12)))!.kind, "agent");
  assert.deepEqual((await db.principalsWithRole(sql, b.id, "VETOER")).map((p) => p.name).sort(), ["Priya", "U_SARAH"]);

  const r = await db.createRequest(sql, { businessId: b.id, requestKey: "0xabc", fn: "pay", requester: A(10), token: "USDC", amount: 400_000_000n, supplier: A(50), ref: "INV-1" });
  assert.equal(r.status, "NEW");
  assert.equal(r.amount, 400_000_000n, "numeric comes back as bigint");
  await db.setRequestStatus(sql, r.id, "PENDING", { bloxTxId: 57n });
  assert.equal((await db.requestByTxId(sql, b.id, 57n))!.id, r.id);
  assert.equal((await db.openRequests(sql, b.id)).length, 1);
  await db.setRequestStatus(sql, r.id, "COMPLETED");
  assert.equal(await db.setRequestStatus(sql, r.id, "PENDING"), undefined, "terminal status is never downgraded");
  assert.equal((await db.requestById(sql, r.id))!.status, "COMPLETED");
  await db.recordApproval(sql, { requestId: r.id, signer: A(11), action: "SIGN_META_APPROVE", sigHash: "0x01" });
  await db.recordExecution(sql, { requestId: r.id, txHash: "0xtx", block: 1n, innerStatus: "COMPLETED", gasUsed: 330_000n });
  await db.recordExecution(sql, { requestId: r.id, txHash: "0xtx", block: 1n, innerStatus: "COMPLETED" });
  assert.equal((await db.executionsOf(sql, r.id)).length, 1, "executions are idempotent per tx");

  await assert.rejects(db.createRequest(sql, { businessId: b.id, requestKey: "0xabc", fn: "pay", requester: A(10) }), /duplicate key/, "request key is unique");

  await db.audit(sql, { businessId: b.id, actor: "U_SARAH", action: "pay.requested", source: "slack", payload: { amount: 400n } });
  const [ev] = await db.auditTrail(sql, b.id);
  assert.equal(ev.action, "pay.requested");
  assert.equal(ev.payload_hash.length, 64);
  assert.deepEqual(ev.payload, { amount: "400" }, "payload stored as a JSON object, bigints as strings");

  await db.upsertSupplier(sql, { businessId: b.id, name: "CloudHost", address: A(60), autoPay: true });
  assert.equal((await db.supplierByName(sql, b.id, "  cloudhost "))!.auto_pay, true, "case-insensitive, trimmed");
  assert.equal((await db.supplierByAddress(sql, b.id, A(60)))!.name, "CloudHost");
  await db.setRequestDetails(sql, r.id, { reason: "INV-1", details: { a: 1 } });
  await db.setRequestDetails(sql, r.id, { details: { b: 2n } });
  assert.deepEqual((await db.requestById(sql, r.id))!.details, { a: 1, b: "2" }, "details merge");

  await db.setCursor(sql, A(3), 100n);
  await db.setCursor(sql, A(3), 90n);
  assert.equal(await db.getCursor(sql, A(3)), 100n, "cursor never moves backwards");
});
