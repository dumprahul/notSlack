// Runs against a throwaway schema in DATABASE_URL_TEST (default postgres://localhost/notslack_test).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import * as db from "../src/index.ts";

const sql = db.connect(process.env.DATABASE_URL_TEST ?? "postgres://localhost/notslack_test");
before(async () => {
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  assert.deepEqual(await db.migrate(sql), ["001_init.sql", "002_suppliers_and_swaps.sql", "003_portal.sql", "004_owner_email.sql", "005_broadcaster.sql", "006_chain_tx.sql", "007_slack.sql"]);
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

test("portal: Privy owner + email member, onboarding progress, team and request lists", async () => {
  const owner = "0x00000000000000000000000000000000000000f1";
  const b = (await db.createPortalBusiness(sql, { slug: "portal-co", name: "Portal Co", ownerWallet: owner, ownerPrivyUserId: "did:privy:owner", factory: owner }))!;
  assert.equal(b.name, "Portal Co");
  assert.equal(b.gov_account, null);
  assert.equal(await db.createPortalBusiness(sql, { slug: "portal-co", name: "Stolen", ownerWallet: owner, ownerPrivyUserId: "did:privy:else", factory: owner }), undefined, "someone else's slug");

  await db.setOnboarding(sql, b.id, { status: "running", step: 3 }, "step 3 · mint");
  await db.setOnboarding(sql, b.id, { step: 4 }, "step 4 · guard");
  const ob = (await db.businessById(sql, b.id))!.onboarding;
  assert.equal(ob.status, "running");
  assert.equal(ob.step, 4);
  assert.deepEqual(ob.log!.map((l) => l.line), ["step 3 · mint", "step 4 · guard"]);

  const m = await db.upsertPortalMember(sql, { businessId: b.id, email: "Priya@Example.com", displayName: "Priya", signerRef: "privy:abcdefghij12", address: "0x00000000000000000000000000000000000000a2", roles: ["FAST_APPROVER"] });
  assert.equal(m.email, "priya@example.com");
  const asPriya = await db.businessesForPrivyUser(sql, "did:privy:priya", "priya@example.com");
  assert.deepEqual(asPriya.map((x) => [x.business.slug, x.role, x.principal?.name]), [["portal-co", "member", "Priya"]]);
  await db.linkMemberPrivy(sql, m.id, "did:privy:priya");
  assert.equal((await db.principalByPrivy(sql, b.id, "did:privy:priya"))!.name, "Priya", "found by Privy id after the first login");
  assert.deepEqual((await db.businessesForPrivyUser(sql, "did:privy:owner")).map((x) => x.role), ["owner"]);
  assert.deepEqual((await db.listTeam(sql, b.id)).map((t) => [t.kind, t.name, t.email]), [["member", "Priya", "priya@example.com"]]);
  assert.equal((await db.listRequests(sql, b.id)).length, 0);
});

test("slack: one-time connect code binds a workspace; people link by email (owner and members)", async () => {
  const owner = "0x00000000000000000000000000000000000000f9";
  const b = (await db.createPortalBusiness(sql, { slug: "slack-co", name: "Slack Co", ownerWallet: owner, ownerPrivyUserId: "did:privy:sowner", factory: owner }))!;
  await sql`UPDATE business SET owner_email = 'boss@example.com' WHERE id = ${b.id}`;
  await db.upsertPortalMember(sql, { businessId: b.id, email: "Dev@Example.com", displayName: "Dev", signerRef: "privy:abcdefghij99", address: "0x00000000000000000000000000000000000000d1", roles: ["REQUESTER"] });

  const { code } = await db.createSlackConnectCode(sql, b.id);
  assert.match(code, /^NS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(await db.bindSlackWorkspace(sql, "NS-NOPE-NOPE", "T1"), undefined, "unknown code");
  assert.equal((await db.bindSlackWorkspace(sql, code.toLowerCase(), "T1"))?.id, b.id, "codes are case-insensitive");
  assert.equal(await db.bindSlackWorkspace(sql, code, "T2"), undefined, "a code works once");
  assert.equal((await db.businessBySlack(sql, "T1"))?.id, b.id);

  // people: owner by owner_email, member by member.email (case-insensitive); strangers are not linked
  assert.deepEqual((await db.linkSlackUser(sql, b.id, "BOSS@example.com", "U_BOSS"))?.kind, "owner");
  assert.deepEqual((await db.linkSlackUser(sql, b.id, "dev@example.com", "U_DEV"))?.roles, ["REQUESTER"]);
  assert.equal(await db.linkSlackUser(sql, b.id, "stranger@example.com", "U_X"), undefined);
  assert.equal((await db.principalBySlack(sql, b.id, "U_DEV"))?.name, "Dev", "the orchestrator now resolves the Slack user");
  assert.equal((await db.businessBySlack(sql, "T1"))?.owner_slack_user_id, "U_BOSS");
  const people = await db.slackPeople(sql, (await db.businessById(sql, b.id))!);
  assert.deepEqual(people.map((p) => [p.kind, p.slackUserId]), [["owner", "U_BOSS"], ["member", "U_DEV"]]);
  assert.equal((await db.slackBusinesses(sql)).length, 0, "not live (no vault) businesses are not polled");

  // an expired code is refused; unbinding clears the links
  const old = await db.createSlackConnectCode(sql, b.id, -1);
  assert.equal(await db.bindSlackWorkspace(sql, old.code, "T3"), undefined, "expired");
  await db.unbindSlackWorkspace(sql, b.id);
  assert.equal(await db.businessBySlack(sql, "T1"), undefined);
  assert.equal((await db.principalBySlack(sql, b.id, "U_DEV")), undefined);
});
