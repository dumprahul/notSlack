import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "nsslack-")), "t.db");

const { channelsFor, rolesHash } = await import("../src/roles.ts");
const { buildApprovalCard, nextText } = await import("../src/cards/approval.ts");
const { cardFromView } = await import("../src/cards/fromRequest.ts");
const store = await import("../src/store.ts");
const { ns, nsSlack, NsError } = await import("../src/notslack.ts");

test("channels follow roles: owner/guardian see everything, requesters no admin channels, viewers only the feeds", () => {
  assert.equal(channelsFor(["OWNER"]).length, 9);
  assert.ok(channelsFor(["GUARDIAN"]).includes("ns-alerts"));
  const req = channelsFor(["REQUESTER"]);
  assert.ok(req.includes("ns-approvals") && !req.includes("ns-team") && !req.includes("ns-alerts"));
  assert.deepEqual(channelsFor([]), ["ns-treasury", "ns-transactions", "ns-suppliers", "ns-activity"]);
  assert.equal(rolesHash(["A", "B"]), rolesHash(["B", "A"]), "order does not matter");
});

test("approval card: real backend statuses, buttons only while PENDING, time-lock gets veto/release/cancel", () => {
  const base = { requestId: "11111111-1111-4111-8111-111111111111", amount: "50 USDC", supplier: "Acme", next: "x" };
  const actions = (b: any[]) => b.find((x) => x.type === "actions")?.elements.map((e: any) => e.action_id) ?? [];
  assert.deepEqual(actions(buildApprovalCard({ ...base, fn: "agentPay", status: "PENDING" })), ["ns_approve", "ns_reject"]);
  assert.deepEqual(actions(buildApprovalCard({ ...base, fn: "payLarge", status: "PENDING", releaseAt: "2026-12-07T00:00:00Z" })), ["ns_veto", "ns_release", "ns_owner_cancel"]);
  for (const s of ["NEW", "REQUESTED", "APPROVING", "COMPLETED", "FAILED", "EXPIRED", "ERROR"]) assert.deepEqual(actions(buildApprovalCard({ ...base, fn: "agentPay", status: s })), [], s);
  const header = buildApprovalCard({ ...base, fn: "pay", status: "APPROVING" })[0].text.text;
  assert.ok(!header.includes("undefined"), header);
  assert.match(nextText("PENDING", { releaseAt: "2026-12-07T00:00:00Z" }), /veto/i);
});

test("cards show the human view: names and units, never raw addresses or base units", () => {
  const c = cardFromView({ id: "id-1", fn: "agentSwap", status: "PENDING", amount: "5 OpenUSD", tokenOut: "USDC", supplier: "0xA2fB9872Ec75dE09d3c39f0aDAD63DCD614C28E1" });
  assert.equal(c.amount, "5 OpenUSD → USDC");
  assert.equal(c.supplier, undefined);
  assert.equal(cardFromView({ id: "i", fn: "pay", status: "PENDING", amount: "50 USDC", supplier: "Acme" }).supplier, "Acme");
});

test("store: card map, single-use pending actions, seen-set", () => {
  store.saveMessage("r1", "T1", "C1", "1.0", "PENDING");
  assert.equal(store.getMessage("r1")?.status, "PENDING");
  store.setMessageStatus("r1", "COMPLETED");
  assert.equal(store.getMessage("r1")?.status, "COMPLETED");
  store.savePendingAction({ id: "a1", teamId: "T1", userId: "U1", channelId: "C1", tool: "pause", input: { reason: "x" }, createdAt: Date.now() });
  assert.equal(store.peekPendingAction("a1")?.tool, "pause");
  assert.ok(store.takePendingAction("a1"), "first take runs it");
  assert.equal(store.takePendingAction("a1"), null, "a double click cannot run it twice");
  assert.equal(store.markSeen("T1", "tx", "h:success"), false);
  assert.equal(store.markSeen("T1", "tx", "h:success"), true);
});

test("ns() / nsSlack() sign with HMAC, send the actor, and map refusals to NsError", async () => {
  const secret = "s".repeat(40);
  const seen: { url?: string; body?: string; auth?: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url, body, auth: req.headers["x-notslack-auth"] as string });
      if (req.url === "/v1/pause") return void res.writeHead(422).end(JSON.stringify({ error: "MissingRole", reason: "needs the GUARDIAN role" }));
      res.writeHead(200).end(JSON.stringify({ ok: true }));
    });
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  process.env.ORCHESTRATOR_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.ORCHESTRATOR_SHARED_SECRET = secret;
  try {
    await ns("overview", { kind: "slack", teamId: "T1", userId: "U1" });
    const [ts, mac] = seen[0].auth!.split(".");
    assert.equal(mac, createHmac("sha256", secret).update(`${ts}.${seen[0].body}`).digest("hex"));
    assert.deepEqual(JSON.parse(seen[0].body!).actor, { kind: "slack", teamId: "T1", userId: "U1" });
    await nsSlack("feed", { teamId: "T1" });
    assert.equal(seen[1].url, "/slack/feed");
    await assert.rejects(ns("pause", { kind: "slack", teamId: "T1", userId: "U2" }), (e: any) => e instanceof NsError && e.status === 422 && e.code === "MissingRole" && /GUARDIAN/.test(e.message));
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("proposals: stored for the owner, single use, expire after a day", async () => {
  process.env.DB_PATH ||= "";
  const { loadProposal, takeProposal, expired, OWNER_ONLY } = await import("../src/proposals.ts");
  assert.ok(OWNER_ONLY.has("addSupplier") && OWNER_ONLY.has("removeSupplier") && OWNER_ONLY.has("unpause"));
  assert.ok(!OWNER_ONLY.has("requestPayment"), "payments are not owner-only");
  const p = { id: "p1", tool: "addSupplier", input: { name: "X", address: "0x" + "1".repeat(40) }, by: "UREQ", createdAt: Date.now(), channelId: "C1" };
  store.setKv("T9", "proposal:p1", JSON.stringify(p));
  assert.equal(loadProposal("T9", "p1")?.by, "UREQ");
  assert.equal(takeProposal("T9", "p1")?.tool, "addSupplier");
  assert.equal(takeProposal("T9", "p1"), null, "a second click gets nothing");
  assert.equal(expired({ ...p, createdAt: Date.now() - 25 * 3600_000 }), true);
});
