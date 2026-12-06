import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeErrorResult, type Hex } from "viem";
import { BusinessTreasuryAbi, NOTSLACK, PLAIN_POOLS, POOLS, TOKENS } from "@notslack/blox";
import { pickPayFn, pickPool, poolCandidates, toUnits, tokenSymbol, fromUnits, revertData, Rejected, reasonText } from "../src/index.ts";

test("staff: pay up to fastCap, payLarge above; agents always agentPay", () => {
  const cap = 500_000_000n;
  assert.equal(pickPayFn("member", cap, cap), "pay");
  assert.equal(pickPayFn("member", cap + 1n, cap), "payLarge");
  assert.equal(pickPayFn("agent", 1n, cap), "agentPay");
  assert.equal(pickPayFn("agent", cap * 10n, cap), "agentPay"); // the vault's agentCap refuses it, not routing
});

test("pool picking finds the seeded pool and the direction", () => {
  const a = pickPool("ETH", "USDC");
  assert.equal(a.name, "ETH_USDC");
  assert.equal(a.zeroForOne, true); // ETH is address(0) → always currency0
  const b = pickPool("USDC", "ETH");
  assert.equal(b.key, POOLS.ETH_USDC);
  assert.equal(b.zeroForOne, false);
  const c = pickPool("OpenUSD", "USDC");
  assert.equal(c.name, "USDC_OpenUSD");
  assert.equal(c.zeroForOne, BigInt(TOKENS.OpenUSD) < BigInt(TOKENS.USDC));
  assert.throws(() => pickPool("USDC", "USDC"), (e: Rejected) => e.code === "SameToken");
});

test("guarded pool first, plain pool as the fallback for V1 vaults", () => {
  const [g, plain] = poolCandidates("ETH", "USDC");
  assert.equal(g!.guarded, true);
  assert.equal(g!.key.hooks, NOTSLACK.TreasuryGuardHook);
  assert.equal(plain!.guarded, false);
  assert.equal(plain!.key, PLAIN_POOLS.ETH_USDC);
  assert.equal(pickPool("ETH", "USDC").key, POOLS.ETH_USDC);
  assert.equal(poolCandidates("OpenUSD", "USDC").length, 2);
});

test("amounts parse per token decimals", () => {
  assert.equal(tokenSymbol(" usdc "), "USDC");
  assert.equal(tokenSymbol("USDT"), "OpenUSD");
  assert.throws(() => tokenSymbol("DAI"), (e: Rejected) => e.code === "UnsupportedToken");
  assert.equal(toUnits("USDC", "1,250.5"), 1_250_500_000n);
  assert.equal(toUnits("ETH", "0.002"), 2_000_000_000_000_000n);
  assert.throws(() => toUnits("USDC", "0.0000001"), (e: Rejected) => e.code === "BadAmount");
  assert.throws(() => toUnits("USDC", "0"), (e: Rejected) => e.code === "BadAmount");
  assert.throws(() => toUnits("USDC", "-5"), (e: Rejected) => e.code === "BadAmount");
  assert.equal(fromUnits("OpenUSD", 6_000_000n), "6");
});

test("revert bytes are found in viem's error chain and read in plain words", () => {
  const data = encodeErrorResult({ abi: BusinessTreasuryAbi, errorName: "AboveFastCap" }) as Hex;
  const viemLike = { name: "CallExecutionError", cause: { name: "RpcRequestError", cause: { data } } };
  assert.equal(revertData(viemLike), data);
  assert.equal(revertData(new Error("fetch failed")), undefined); // network trouble is not a vault answer
  assert.match(reasonText("AboveFastCap"), /fast-approval cap/);
  assert.equal(reasonText("SomethingNew"), "SomethingNew");
});

test("payLarge outlives whatever time lock the account has; other deadlines are fixed", async () => {
  const { deadlineSec, RELEASE_GRACE_SEC } = await import("../src/index.ts");
  assert.equal(deadlineSec("payLarge", 86_400n), 86_400n + RELEASE_GRACE_SEC);
  assert.equal(deadlineSec("payLarge", 7n * 86_400n), 7n * 86_400n + RELEASE_GRACE_SEC); // the old fixed 72h would expire before release
  assert.equal(deadlineSec("pay", 30n * 86_400n), 86_400n);
  assert.throws(() => deadlineSec("unknownFn", 86_400n));
});

test("veto covers every delay-only function, approve every signed one (spec §8.1)", async () => {
  const { VETOABLE, APPROVABLE } = await import("../src/index.ts");
  for (const fn of ["payLarge", "setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setAdapter", "setSwapParams", "unpause"]) assert.ok(VETOABLE.has(fn), fn);
  for (const fn of ["pay", "agentPay", "swap", "agentSwap", "agentAutoPay", "pause"]) assert.ok(!VETOABLE.has(fn), fn);
  assert.deepEqual([...APPROVABLE].sort(), ["agentPay", "pay", "swap"]);
});
