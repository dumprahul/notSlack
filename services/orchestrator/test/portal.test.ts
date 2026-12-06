import { test } from "node:test";
import assert from "node:assert/strict";
import { POOLS, TOKENS } from "@notslack/blox";
import { checkConfig, policyFromUnits, policyToUnits, setupFromConfig, type PortalConfig } from "../src/portal.ts";

const policy = { enabled: true, fastCap: 500, dailyLimit: 5000, agentCap: 200, agentDailyLimit: 1000, autoCap: 100, autoDailyLimit: 300, swapCap: 1000, dailySwapLimit: 10000, agentSwapCap: 200, agentDailySwapLimit: 1000 };
const eth = { enabled: true, fastCap: 0.2, dailyLimit: 2, agentCap: 0.08, agentDailyLimit: 0.4, autoCap: 0.04, autoDailyLimit: 0.12, swapCap: 0.4, dailySwapLimit: 4, agentSwapCap: 0.08, agentDailySwapLimit: 0.4 };
const supplier = "0x00000000000000000000000000000000000000a1";
const good: PortalConfig = {
  name: "Portal Co",
  slug: "portal-co",
  timeLockSec: 86_400,
  tokens: { USDC: policy, OpenUSD: policy, ETH: eth },
  suppliers: [{ name: "CloudHost", address: supplier, autoPay: true, monthlyCap: 50, token: "OpenUSD" }],
  autoPayEnabled: true,
  pools: { "ETH / USDC": { staff: true, agent: false }, "USDC / OpenUSD": { staff: true, agent: true } },
  maxSlippageBps: 50,
  maxAgentSwapsPerDay: 10,
  members: [
    { name: "Sarah", email: "sarah@x.co", roles: ["REQUESTER", "VETOER"] },
    { name: "Priya", email: "priya@x.co", roles: ["FAST_APPROVER"] },
  ],
  agents: [{ name: "Invoice Bot", type: "worker" }, { name: "Risk Agent", type: "watchdog" }],
};

test("a complete wizard config passes", () => assert.deepEqual(checkConfig(good), []));

test("checkConfig says what the chain would refuse", () => {
  const bad: PortalConfig = {
    ...good,
    slug: "X",
    timeLockSec: 60,
    suppliers: [{ name: "Short", address: "0x4a1c…9e2c", autoPay: true }],
    members: [{ name: "Sarah", email: "nope", roles: ["REQUESTER", "OWNER"] }],
    agents: [],
  };
  const errs = checkConfig(bad).join(" | ");
  for (const want of ["slug", "time lock", "full 0x address", "auto-pay needs", "needs an email", "unknown role OWNER", "approver", "guardian"]) assert.match(errs, new RegExp(want));
});

test("setupFromConfig: whole units → on-chain units, pools by pair, auto-pay caps", () => {
  const s = setupFromConfig(good);
  assert.deepEqual(s.tokens, ["USDC", "OpenUSD", "ETH"]);
  assert.equal(s.policies!.USDC!.fastCap, 500_000_000n);
  assert.equal(s.policies!.ETH!.agentCap, 80_000_000_000_000_000n);
  assert.deepEqual(s.autoPay, [{ supplier: "0x00000000000000000000000000000000000000A1", token: "OpenUSD", monthlyCap: 50_000_000n }]);
  assert.deepEqual(s.pools, [
    { key: POOLS.ETH_USDC, staff: true, agent: false },
    { key: POOLS.USDC_OpenUSD, staff: true, agent: true },
  ]);
  assert.equal(TOKENS.USDC.length, 42);
});

test("policy units round-trip", () => {
  const back = policyToUnits("ETH", policyFromUnits("ETH", eth));
  assert.deepEqual(back, eth);
});

test("recovery: a member's email or any 0x address; broadcaster: notslack or dedicated", () => {
  assert.deepEqual(checkConfig({ ...good, recovery: "priya@x.co", broadcaster: "dedicated" }), []);
  assert.deepEqual(checkConfig({ ...good, recovery: "0x00000000000000000000000000000000000000b2" }), []);
  assert.match(checkConfig({ ...good, recovery: "stranger@x.co" }).join(), /recovery/);
  assert.match(checkConfig({ ...good, recovery: "0x1234" }).join(), /recovery/);
  assert.match(checkConfig({ ...good, broadcaster: "mine" as never }).join(), /broadcaster/);
});
