import { test } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { runGraph, useModels, type Invokable } from "../src/agent/graph.js";
import { validateProposal } from "../src/agent/guard.js";
import { toolsFor } from "../src/agent/prompts.js";
import type { OverviewData } from "../src/cards/overview.js";

const actor = { kind: "slack" as const, teamId: "T1", userId: "U1" };
const snap: OverviewData = {
  business: "Acme Ltd",
  role: "owner",
  paused: false,
  tokens: [{ token: "USDC", balance: "5,000", enabled: true, leftToday: {}, caps: {} }],
  suppliers: [{ name: "Acme Corp", address: "0x1111111111111111111111111111111111111111", autoPay: false }],
  pending: [{ id: "8f3a1c2e-0000-4000-8000-000000000001", fn: "pay", status: "PENDING", amount: "100 USDC", supplier: "Acme Corp" }],
  timeLock: { text: "1h" },
  autoPayEnabled: false,
};

const say = (text: string) => new AIMessage({ content: text });
const call = (name: string, args: Record<string, any>, id = "t1") => new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] });

/** A model that returns scripted replies in order and remembers what it was shown. */
function scripted(replies: AIMessage[]) {
  const seen: BaseMessage[][] = [];
  const m: Invokable = { invoke: async (msgs) => (seen.push(msgs), replies.shift() ?? say("(script ended)")) };
  return { m, seen };
}
const setup = (route: string, agentReplies: AIMessage[]) => {
  const agent = scripted(agentReplies);
  useModels({ router: { invoke: async () => say(route) }, agent: () => agent.m });
  return agent;
};

test("payment: loose text becomes one clean proposal", async () => {
  setup("payments", [call("requestPayment", { to: "acme corp", amount: "1,500", token: "usdc" }), say("Proposed paying Acme Corp 1500 USDC.")]);
  const r = await runGraph("pay acme 1,500 usdc", actor, snap, "t-pay");
  assert.equal(r.route, "payments");
  assert.deepEqual(r.proposals, [{ tool: "requestPayment", input: { to: "Acme Corp", amount: "1500", token: "USDC" } }]);
  assert.match(r.text, /Proposed/);
});

test("guard: unknown supplier or too much money is refused and fed back to the model", async () => {
  const a = setup("payments", [call("requestPayment", { to: "Nobody", amount: "10", token: "USDC" }), call("requestPayment", { to: "Acme Corp", amount: "9999", token: "USDC" }, "t2"), say("I could not queue that.")]);
  const r = await runGraph("pay nobody", actor, snap, "t-guard");
  assert.equal(r.proposals.length, 0);
  const shown = JSON.stringify(a.seen.at(-1)!.map((m) => m.content));
  assert.match(shown, /not a registered supplier/);
  assert.match(shown, /less than 9999/);
});

test("specialists only get their own tools", async () => {
  setup("analyst", [call("pause", {}), say("I can only read.")]);
  const r = await runGraph("pause everything", actor, snap, "t-scope");
  assert.equal(r.proposals.length, 0);
  assert.ok(!toolsFor("analyst").some((t) => t.name === "pause"));
  assert.ok(toolsFor("governance").some((t) => t.name === "pause"));
  assert.equal(toolsFor("chat").length, 0);
});

test("approvals: a short request id is expanded to the full pending id", async () => {
  setup("approvals", [call("approve", { requestId: "8f3a1c" }), say("Proposed approving it.")]);
  const r = await runGraph("approve 8f3a1c", actor, snap, "t-appr");
  assert.equal(r.proposals[0].input.requestId, "8f3a1c2e-0000-4000-8000-000000000001");
});

test("a thread remembers earlier turns", async () => {
  const a = setup("chat", [say("Hi!"), say("You asked hello.")]);
  await runGraph("hello", actor, snap, "t-mem");
  await runGraph("what did I say?", actor, snap, "t-mem");
  const second = a.seen.at(-1)!.map((m) => String(m.content)).join("|");
  assert.match(second, /hello/);
  assert.match(second, /Hi!/);
});

test("identical proposals are queued once", async () => {
  setup("payments", [call("swap", { tokenIn: "USDC", tokenOut: "ETH", amountIn: "10" }), call("swap", { tokenIn: "usdc", tokenOut: "eth", amountIn: "10" }, "t2"), say("Proposed.")]);
  const r = await runGraph("swap 10 usdc to eth", actor, snap, "t-dupe");
  assert.equal(r.proposals.length, 1);
});

test("validateProposal: paused treasury, bad address, same-token swap", () => {
  assert.equal(validateProposal("requestPayment", { to: "Acme Corp", amount: "1", token: "USDC" }, { ...snap, paused: true }).ok, false);
  assert.equal(validateProposal("addSupplier", { name: "X", address: "0x123" }, snap).ok, false);
  assert.equal(validateProposal("swap", { tokenIn: "ETH", tokenOut: "eth", amountIn: "1" }, snap).ok, false);
  assert.equal(validateProposal("unpause", {}, snap).ok, false);
});
