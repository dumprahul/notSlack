import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, forecast, reconcile, refusalBurst, staleRequests } from "../src/agents/reports.js";
import { AGENTS } from "../src/agents/catalog.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "nsagents-")), "t.db");
const { statusOf } = await import("../src/agents/registry.ts");

const now = new Date("2026-12-06T10:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const req = (o: any) => ({ id: "abcdef12-0000-4000-8000-000000000000", fn: "pay", status: "PENDING", amount: "100 USDC", supplier: "Acme", createdAt: ago(5), ...o });
const o = { paused: false, tokens: [{ token: "USDC", balance: "1,000" }, { token: "ETH", balance: "0.5" }] };

test("forecaster: warns when pending requests and bills would use up the balance", () => {
  assert.deepEqual(forecast(o, [req({})], [], now), []);
  assert.match(forecast(o, [req({ amount: "900 USDC" })], [], now)[0], /🟠.*90%/);
  assert.match(forecast(o, [req({ amount: "1500 USDC" })], [], now)[0], /🔴.*holds only 1,000 USDC/);
  const bill = { id: 1, teamId: "T", supplier: "Host", amount: "950", token: "USDC", day: 8, addedBy: "U", lastRun: null };
  assert.match(forecast(o, [], [bill], now)[0], /🟠/, "a bill due within 7 days counts");
  assert.deepEqual(forecast(o, [], [{ ...bill, day: 28 }], now), [], "a bill later in the month does not");
});

test("reconciler: completed without a transaction, stuck requests and reverted transactions", () => {
  const txs = [{ hash: "0xaaaaaaaaaaaa", at: "", tag: "pay", label: "x", status: "success", requestId: "ok1", fromName: null, toName: null }];
  assert.deepEqual(reconcile([req({ id: "ok1", status: "COMPLETED" })], txs, now.getTime()), []);
  assert.match(reconcile([req({ id: "ghost000", status: "COMPLETED" })], txs, now.getTime())[0], /no matching on-chain transaction/);
  assert.match(reconcile([req({ status: "APPROVING", createdAt: ago(90) })], [], now.getTime())[0], /"approving" for/);
  assert.match(reconcile([], [{ ...txs[0], status: "reverted" }], now.getTime())[0], /reverted/);
});

test("reminder: waiting requests after the threshold, and a time lock that has ended", () => {
  assert.equal(staleRequests([req({ createdAt: ago(10) })], 30, now.getTime()).length, 0);
  assert.equal(staleRequests([req({ createdAt: ago(45) })], 30, now.getTime())[0].kind, "waiting");
  assert.equal(staleRequests([req({ createdAt: ago(900), releaseAt: ago(20) })], 30, now.getTime())[0].kind, "release");
  assert.equal(staleRequests([req({ releaseAt: new Date(now.getTime() + 3600_000).toISOString() })], 30, now.getTime()).length, 0, "still inside the veto window");
  assert.equal(staleRequests([req({ status: "COMPLETED", createdAt: ago(900) })], 30, now.getTime()).length, 0);
});

test("circuit breaker: five refusals in ten minutes", () => {
  const act = (m: number) => ({ at: ago(m), actor: "Bot", action: "x", source: "agent", text: `refused ${m}`, tone: "refused" as const });
  assert.equal(refusalBurst([act(1), act(2), act(3), act(4)], now.getTime()).length, 0);
  assert.equal(refusalBurst([act(1), act(2), act(3), act(4), act(5)], now.getTime()).length, 5);
  assert.equal(refusalBurst([act(1), act(2), act(3), act(4), act(30)], now.getTime()).length, 0, "an old refusal does not count");
});

test("report: balances, the last day, what waits and what needs attention", () => {
  const f = { name: "Acme", requests: [req({ id: "d1", status: "COMPLETED", amount: "40 USDC", createdAt: ago(60) }), req({})], transactions: [], activity: [] };
  const text = buildReport(o, f, [], [], now);
  assert.match(text, /1,000 USDC · 0.5 ETH/);
  assert.match(text, /1 completed \(40 USDC\)/);
  assert.match(text, /100 USDC → Acme/);
  assert.match(text, /Nothing needs attention/);
  assert.match(buildReport(o, f, [], ["🔴 low"], now), /Needs attention/);
});

test("roster: every agent has a distinct id and name; key-needing agents report it", () => {
  assert.equal(new Set(AGENTS.map((a) => a.id)).size, AGENTS.length);
  assert.ok(AGENTS.length >= 8);
  const inv = AGENTS.find((a) => a.id === "invoice")!;
  const risk = AGENTS.find((a) => a.id === "risk")!;
  const reporter = AGENTS.find((a) => a.id === "reporter")!;
  assert.equal(statusOf("T-none", inv, {}), "needs-key");
  assert.equal(statusOf("T-none", risk, {}), "flags-only");
  assert.equal(statusOf("T-none", inv, { INVOICE_BOT_KEY: "k" }), "active");
  assert.equal(statusOf("T-none", reporter, {}), "active", "keyless agents are on from the start");
});
