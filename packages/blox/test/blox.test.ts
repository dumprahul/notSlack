import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeErrorResult, getAddress, keccak256, toBytes, type Address } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { RoleConfigActionType as RA, GuardConfigActionType as GA, TxAction as A } from "@bloxchain/sdk";
import {
  NOTSLACK,
  TOKENS,
  SEL,
  SIG,
  OP_TYPE,
  OP_NAME,
  VAULT_FNS,
  PATH,
  DELAY_ONLY,
  SIGNED,
  ONE_SIG,
  actionsOf,
  bitmap,
  roleModel,
  guardActions,
  roleActions,
  splitByGas,
  BATCH_GAS,
  decodeRevert,
  OUT_OF_GAS,
  BusinessTreasuryAbi,
  buildInitConfig,
  defaultPolicy,
  businessId,
  vaultParams,
  localSigner,
  POOLS,
  PLAIN_POOLS,
  NOTSLACK_V1,
  poolId,
  type Org,
} from "../src/index.ts";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`) as Address;
const ORG: Org = {
  owner: a(1),
  broadcasters: [a(2), a(3)],
  recovery: a(3),
  requesters: [a(10)],
  fastApprovers: [a(11)],
  agents: [a(12)],
  vetoers: [a(10), a(13), a(11), a(14)],
  guardians: [a(3), a(14)],
};

test("addresses match contracts/deployments/84532.json", () => {
  const d = JSON.parse(readFileSync(new URL("../../../contracts/deployments/84532.json", import.meta.url), "utf8"));
  for (const [k, v] of Object.entries(NOTSLACK)) assert.equal(getAddress(d[k]), getAddress(v), k);
  for (const [k, v] of Object.entries(NOTSLACK_V1)) assert.equal(getAddress(d[`${k}V1`]), getAddress(v), `${k}V1`);
  assert.equal(getAddress(d.USDC), TOKENS.USDC);
});

test("selectors equal the ones proven on-chain in the P1 spike", () => {
  assert.equal(SEL.createBusiness, "0x83d136b0");
  assert.equal(SEL.pay, "0x63bbe2fb");
  assert.equal(SEL.payLarge, "0x97129bcf");
  assert.equal(SEL.agentSwap, "0x86b09bcb");
  assert.equal(SEL.pause, "0x8456cb59");
  assert.equal(SEL.swap, "0x1fd35bfc");
  assert.equal(SEL.agentAutoPay, "0x4aee4a2f");
  assert.equal(SIG.pay, "pay(bytes32,address,address,uint256,bytes32,uint64)");
});

test("operation types = keccak(name) and match the spike's live schema", () => {
  assert.equal(OP_TYPE.pay, "0x017399c4b596af557a600d6083540f318567e5474a6aeb8fd1fbd826b8f36040");
  assert.equal(OP_TYPE.pause, "0xf0344f49af53d136ef85ab0b6d72a6058b6ba2bb2f26b6b509a318620aa0c983");
  for (const fn of Object.keys(OP_NAME) as (keyof typeof OP_NAME)[]) assert.equal(OP_TYPE[fn], keccak256(toBytes(OP_NAME[fn])));
});

test("every non-view vault function is governed, with the spec §7 path", () => {
  const governed = BusinessTreasuryAbi.filter((x: any) => x.type === "function" && !["view", "pure"].includes(x.stateMutability) && x.name !== "initialize").map((x: any) => x.name).sort();
  assert.deepEqual(governed, [...VAULT_FNS].sort());
  for (const fn of ["agentSwap", "agentAutoPay", "pause", "createBusiness"] as const) assert.equal(PATH[fn], "ONE_SIG");
  for (const fn of ["pay", "agentPay", "swap"] as const) assert.equal(PATH[fn], "SIGNED");
  for (const fn of ["payLarge", "unpause", "setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setAdapter", "setSwapParams"] as const) assert.equal(PATH[fn], "DELAY_ONLY");
});

test("DELAY_ONLY never allows a signed approval; ONE_SIG is exactly sign+execute", () => {
  assert.ok(!DELAY_ONLY.includes(A.SIGN_META_APPROVE as any));
  assert.ok(!DELAY_ONLY.includes(A.SIGN_META_REQUEST_AND_APPROVE as any));
  assert.ok(!SIGNED.includes(A.EXECUTE_TIME_DELAY_APPROVE as any));
  assert.deepEqual([...ONE_SIG], [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE]);
  assert.equal(bitmap(actionsOf("payLarge")), 0b100100111);
});

test("role model follows §8.1 and every grant fits its function's action set", () => {
  const roles = roleModel(ORG);
  const names = roles.map((r) => r.name);
  assert.deepEqual(names, ["OWNER_ROLE", "BROADCASTER_ROLE", "REQUESTER", "FAST_APPROVER", "AI_AGENT", "VETOER", "GUARDIAN"]);
  const byName = Object.fromEntries(roles.map((r) => [r.name, r]));
  const sels = Object.fromEntries(Object.entries(SEL).map(([k, v]) => [v, k]));
  for (const r of roles)
    for (const g of r.grants) {
      const fn = sels[g.selector] as keyof typeof SEL | undefined;
      if (fn) for (const act of g.actions) assert.ok(actionsOf(fn).includes(act), `${r.name} ${fn} ${act} not in action set`);
      assert.deepEqual(g.handlerFor, [g.selector], "handlerFor must be the selector itself");
    }
  // agent: no pay, no pause, no approvals
  const agentSels = byName.AI_AGENT.grants.map((g) => g.selector);
  assert.ok(!agentSels.includes(SEL.pay) && !agentSels.includes(SEL.pause));
  // approver can never approve payLarge
  assert.ok(!byName.FAST_APPROVER.grants.some((g) => g.selector === SEL.payLarge));
  // vetoer wallets are deduplicated + checksummed
  assert.equal(byName.VETOER.wallets.length, 4);
  // owner gets admin grants when it is the admin
  assert.ok(byName.OWNER_ROLE.grants.some((g) => g.selector === SEL.setTokenPolicy));
});

test("separate admin wallet → ADMIN_REQUESTER + LARGE_APPROVER roles with gates", () => {
  const roles = roleModel({ ...ORG, admin: a(99) });
  const n = roles.map((r) => r.name);
  assert.ok(n.includes("ADMIN_REQUESTER") && n.includes("LARGE_APPROVER"));
  const owner = roles.find((r) => r.name === "OWNER_ROLE")!;
  assert.equal(owner.grants.length, 1, "owner keeps only createBusiness");
});

test("guard actions: 15 registrations + 15 whitelists, factory only for createBusiness", () => {
  const acts = guardActions({ factory: a(100), vault: a(200) });
  assert.equal(acts.filter((x) => x.actionType === GA.REGISTER_FUNCTION).length, 15);
  assert.equal(acts.filter((x) => x.actionType === GA.ADD_TARGET_TO_WHITELIST).length, 15);
  assert.equal(acts.filter((x) => x.label.includes(a(100))).length, 1);
  // resume: nothing to do when everything is there
  const registered = new Set(Object.values(SEL).map((s) => s.toLowerCase()));
  const whitelisted = new Map(Object.entries(SEL).map(([k, s]) => [s.toLowerCase(), [k === "createBusiness" ? a(100) : a(200)]]));
  assert.equal(guardActions({ factory: a(100), vault: a(200) }, { registered, whitelisted }).length, 0);
});

test("role actions: create before grants before wallets; resume skips what exists", () => {
  const acts = roleActions(ORG);
  const firstGrantForRequester = acts.findIndex((x) => x.label.startsWith("REQUESTER ←"));
  const createRequester = acts.findIndex((x) => x.label.startsWith("create role REQUESTER"));
  assert.ok(createRequester >= 0 && createRequester < firstGrantForRequester);
  assert.equal(acts.filter((x) => x.actionType === RA.CREATE_ROLE).length, 5);
  const wallets = acts.filter((x) => x.actionType === RA.ADD_WALLET).length;
  assert.equal(wallets, 1 + 1 + 1 + 4 + 2);
  // conflicting existing grant is refused, not silently widened
  const reqHash = keccak256(toBytes("REQUESTER"));
  const perms = new Map([[reqHash.toLowerCase(), new Map([[SEL.pay.toLowerCase(), bitmap([A.SIGN_META_APPROVE])]])]]);
  assert.throws(() => roleActions(ORG, { roles: new Set([reqHash.toLowerCase()]), perms }), /Remove it first/);
});

test("batches are split by gas and stay under the per-tx cap", () => {
  const acts = roleActions(ORG);
  const batches = splitByGas("role", acts);
  assert.equal(batches.flatMap((b) => b.actions).length, acts.length);
  for (const b of batches) assert.ok(b.gasLimit <= BATCH_GAS.maxInner, `${b.gasLimit}`);
  assert.ok(batches.length >= 2, "full Nimbus role setup needs more than one signature");
  const g = splitByGas("guard", guardActions({ factory: a(100), vault: a(200) }));
  for (const b of g) assert.ok(b.gasLimit <= BATCH_GAS.maxInner);
});

test("decodeRevert: vault custom errors, Bloxchain errors, empty = out of gas", () => {
  const data = encodeErrorResult({ abi: BusinessTreasuryAbi, errorName: "AboveFastCap" } as any);
  assert.equal(decodeRevert(data).name, "AboveFastCap");
  assert.equal(decodeRevert("0x").name, OUT_OF_GAS);
  assert.equal(decodeRevert("0xee142cd7" + "0".repeat(128) as any).name, "BeforeReleaseTime");
  assert.match(decodeRevert("0xdeadbeef").name, /^Unknown/);
});

test("init config defaults (§7.1) and encoding", () => {
  const cfg = buildInitConfig({ suppliers: [a(50)] });
  assert.equal(cfg.tokens.length, 3);
  assert.equal(defaultPolicy("USDC").fastCap, 500_000_000n);
  assert.equal(defaultPolicy("ETH").fastCap, 200_000_000_000_000_000n);
  assert.equal(defaultPolicy("USDC", 0.01).fastCap, 5_000_000n);
  assert.equal(cfg.pools.length, 3);
  assert.equal(POOLS.ETH_USDC.tickSpacing, 15);
  // Guarded and plain pools share pair/fee/spacing but differ by hook, so they are different v4 pools.
  assert.equal(POOLS.ETH_USDC.hooks, NOTSLACK.TreasuryGuardHook);
  assert.equal(PLAIN_POOLS.ETH_USDC.hooks, "0x0000000000000000000000000000000000000000");
  assert.notEqual(poolId(POOLS.ETH_USDC), poolId(PLAIN_POOLS.ETH_USDC));
  // The hook's address carries exactly afterInitialize | beforeSwap | afterSwap (v4 reads permissions from it).
  assert.equal(BigInt(NOTSLACK.TreasuryGuardHook) & 0x3fffn, (1n << 12n) | (1n << 7n) | (1n << 6n));
  assert.equal(businessId("nimbus-labs").length, 66);
  const p = vaultParams("pause", []);
  assert.equal(p, "0x");
});

test("localSigner signs the raw digest (no personal_sign prefix)", async () => {
  const pk = generatePrivateKey();
  const s = localSigner(pk);
  const digest = keccak256(toBytes("x"));
  const sig = await s.signDigest(digest);
  assert.equal(sig, await privateKeyToAccount(pk).sign({ hash: digest }));
});

test("time lock: Bloxchain bounds (1-90 days), wording, and the TIMELOCK_UPDATE call", async () => {
  const { checkTimeLock, formatTimeLock, timeLockUpdateCall, TIME_LOCK_UPDATE_HANDLER } = await import("../src/index.ts");
  const { OPERATION_TYPES } = await import("@bloxchain/sdk");
  const { decodeAbiParameters } = await import("viem");
  assert.equal(checkTimeLock(86_400n), 86_400n);
  assert.equal(checkTimeLock(90n * 86_400n), 90n * 86_400n);
  assert.throws(() => checkTimeLock(43_200n), RangeError);
  assert.throws(() => checkTimeLock(91n * 86_400n), RangeError);
  assert.deepEqual([formatTimeLock(86_400n), formatTimeLock(172_800n), formatTimeLock(90_000n)], ["24h", "2 days", "25h"]);
  const gov = "0x527b583a5028e6E8F3fd1b6d38c615421dcfdF1e";
  const c = timeLockUpdateCall(gov, 259_200n);
  assert.equal(c.target, gov);
  assert.equal(c.selector, "0x949ab909"); // executeTimeLockUpdate(uint256)
  assert.equal(c.operationType, OPERATION_TYPES.TIMELOCK_UPDATE);
  assert.deepEqual(decodeAbiParameters([{ type: "uint256" }], c.params), [259_200n]);
  assert.equal(TIME_LOCK_UPDATE_HANDLER, "0x987f9928");
  assert.throws(() => timeLockUpdateCall(gov, 3_600n), RangeError);
});

test("guard: decodeGuardedSwaps keeps the hook's events for one vault; isGuardedPool by hook address", async () => {
  const { decodeGuardedSwaps, isGuardedPool, TreasuryGuardHookAbi } = await import("../src/index.ts");
  const { encodeAbiParameters, encodeEventTopics } = await import("viem");
  const vault = "0x0643eebD761c27Dff71D9b91c749ff9543200A38" as Address;
  const ev = (address: Address, v: Address, out: bigint) => ({
    address,
    topics: encodeEventTopics({ abi: TreasuryGuardHookAbi, eventName: "GuardedSwap", args: { vault: v, poolId: poolId(POOLS.USDC_OpenUSD) } }),
    data: encodeAbiParameters([{ type: "bool" }, { type: "uint256" }, { type: "uint256" }, { type: "int24" }], [true, 1_000_000n, out, 3]),
  });
  const logs = [ev(NOTSLACK.TreasuryGuardHook, vault, 998_945n), ev(NOTSLACK.TreasuryGuardHook, NOTSLACK.OpenUSD, 5n), ev(NOTSLACK.OpenUSD, vault, 7n)] as any;
  assert.deepEqual(decodeGuardedSwaps(logs, { vault }), [
    { vault: getAddress(vault), poolId: poolId(POOLS.USDC_OpenUSD), byAgent: true, amountIn: 1_000_000n, amountOut: 998_945n, tickAfter: 3 },
  ]);
  assert.equal(decodeGuardedSwaps(logs).length, 2, "events from other contracts are ignored");
  assert.equal(isGuardedPool(POOLS.ETH_USDC), true);
  assert.equal(isGuardedPool(PLAIN_POOLS.ETH_USDC), false);
});
