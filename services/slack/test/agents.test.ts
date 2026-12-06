import { test } from "node:test";
import assert from "node:assert/strict";
import { AIMessage } from "@langchain/core/messages";
import { useModels } from "../src/agent/graph.js";
import { decide, isStaff, parseInvoice, runInvoice } from "../src/agents/invoiceBot.js";
import { assess } from "../src/agents/riskAgent.js";

const overview = {
  paused: false,
  autoPayEnabled: true,
  suppliers: [{ name: "CloudHost", autoPay: true }, { name: "Acme Design", autoPay: false }],
  tokens: [{ token: "USDC", caps: { autoPay: "100", agentPay: "200" } }],
};

test("invoice bot: small invoice to an auto-pay supplier is auto-paid; anything else goes to a human", () => {
  assert.equal(decide({ supplier: "cloudhost", amount: "50", token: "usdc", invoice: "INV-1" }, overview).route, "autoPay");
  assert.equal(decide({ supplier: "CloudHost", amount: "150", token: "USDC", invoice: "INV-1" }, overview).route, "requestPayment", "above the auto-pay limit");
  assert.equal(decide({ supplier: "CloudHost", amount: "50", token: "USDC" }, overview).route, "requestPayment", "no invoice number");
  assert.equal(decide({ supplier: "Acme Design", amount: "50", token: "USDC", invoice: "X" }, overview).route, "requestPayment", "not an auto-pay supplier");
  assert.equal(decide({ supplier: "Nobody", amount: "50", token: "USDC" }, overview).route, "refuse");
  assert.equal(decide({ supplier: "CloudHost", amount: "50", token: "USDC" }, { ...overview, paused: true }).route, "refuse");
  assert.equal(decide({ supplier: "CloudHost", amount: "-5", token: "USDC" }, overview).route, "refuse");
});

test("invoice bot: only staff may hand it invoices, and it needs its key", async () => {
  assert.equal(isStaff({ role: "member", roles: ["VETOER"] }), false);
  assert.equal(isStaff({ role: "member", roles: ["REQUESTER"] }), true);
  assert.match((await runInvoice("invoice x", { asker: { role: "member", roles: ["VETOER"] }, key: "k" })).text, /Only team members/);
  assert.match((await runInvoice("invoice x", { asker: { role: "owner" } })).text, /INVOICE_BOT_KEY/);
});

test("invoice bot: the LLM only extracts fields (scripted model, junk in → error out)", async () => {
  useModels({ router: { invoke: async () => new AIMessage("chat") }, agent: () => ({ invoke: async () => new AIMessage('```json\n{"supplier":"CloudHost","amount":"50","token":"USDC","invoice":"INV-7","reason":null}\n```') }) });
  assert.deepEqual(await parseInvoice("CloudHost invoice INV-7, $50"), { supplier: "CloudHost", amount: "50", token: "USDC", invoice: "INV-7", reason: undefined });
  useModels({ router: { invoke: async () => new AIMessage("chat") }, agent: () => ({ invoke: async () => new AIMessage("sorry, no") }) });
  assert.ok("error" in (await parseInvoice("blah")));
  useModels(undefined);
});

test("risk agent: supplier changes and large payments are flagged; a normal payment is not", () => {
  assert.equal(assess({ id: "1", fn: "pay", status: "PENDING", amount: "50 USDC" }).level, "low");
  assert.equal(assess({ id: "2", fn: "setRecipient", status: "PENDING" }).level, "medium");
  assert.equal(assess({ id: "3", fn: "payLarge", status: "PENDING", amount: "2,000 USDC" }).level, "medium");
  assert.equal(assess({ id: "4", fn: "payLarge", status: "PENDING", amount: "25,000 USDC" }).level, "high");
  assert.equal(assess({ id: "5", fn: "pay", status: "PENDING", amount: "5 USDC", requester: "Dev" }, 6).level, "medium", "burst");
});
