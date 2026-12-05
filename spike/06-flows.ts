// Spike 06: real notSlack flows on Base Sepolia through 0xGov.
import { readFileSync } from "node:fs";
import { encodeAbiParameters, parseAbiParameters, parseAbi, decodeErrorResult, keccak256, toHex, type Address, type Hex } from "viem";
import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS as G,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RR,
  RUNTIME_RBAC_OPERATION_TYPES as ROPS,
  RoleConfigActionType as RA,
  TxAction as A,
  txIdFromReceipt,
  readInnerOutcomes,
  roleConfigBatchExecutionParams,
  encodeRevokeWallet,
} from "@bloxchain/sdk";
import { publicClient, addr, load, save, sdk, signNew, signExisting, settle, expectFail, deployments, roleHash, type Who } from "./lib.ts";
import { SEL } from "./notslack.ts";

const st = load();
const { gov, vault, opTypes } = st as { gov: Address; vault: Address; opTypes: Record<string, Hex> };
const d = deployments();
const results: Record<string, unknown> = {};
const vaultAbi = JSON.parse(readFileSync(new URL("../contracts/out/BusinessTreasury.sol/BusinessTreasury.json", import.meta.url), "utf8")).abi;
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const bal = (t: Address, who: Address) => publicClient.readContract({ address: t, abi: erc20, functionName: "balanceOf", args: [who] });

const PAY = parseAbiParameters("bytes32 id, address token, address to, uint256 amount, bytes32 ref, uint64 deadline");
const SWAP = parseAbiParameters("bytes32 id, (address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key, bool zeroForOne, uint256 amountIn, uint64 deadline");
const nowSec = async () => (await publicClient.getBlock()).timestamp;
const rid = (s: string) => keccak256(toHex(`${s}-${Date.now()}`));

function decodeVault(result?: Hex) {
  if (!result || result === "0x") return "(empty revert data → out of gas or bare revert)";
  try {
    const e = decodeErrorResult({ abi: vaultAbi, data: result });
    return `${e.errorName}(${(e.args ?? []).join(",")})`;
  } catch {
    return `undecoded ${result.slice(0, 74)}`;
  }
}
async function outcomes(label: string, hash: Hex) {
  const r = await settle(label, hash);
  return readInnerOutcomes(r).map((o) => ({ ...o, vaultReason: o.statusName === "FAILED" ? decodeVault(o.result) : undefined }));
}
/** REQUESTER (or OWNER) puts a request on-chain via executeWithTimeLock. */
async function request(who: Who, fn: "pay" | "payLarge", amount: bigint, deadlineIn = 3600n) {
  const params = encodeAbiParameters(PAY, [rid(fn), d.USDC, addr("SUPPLIER"), amount, keccak256(toHex("INV")), (await nowSec()) + deadlineIn]);
  const { guard } = sdk(gov, who);
  const res = await guard.executeWithTimeLock(vault, 0n, SEL[fn], params, 500_000n, opTypes[fn], { from: addr(who) });
  const r = await settle(`${who} requests ${fn}(${amount})`, res.hash);
  return txIdFromReceipt(r)!;
}
async function signedApprove(who: Who, txId: bigint) {
  const m = await signExisting(gov, who, txId, G.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, A.SIGN_META_APPROVE);
  return sdk(gov, "BROADCASTER").guard.approveTimeLockExecutionWithMetaTx(m, { from: addr("BROADCASTER") });
}
async function signedCancel(who: Who, txId: bigint) {
  const m = await signExisting(gov, who, txId, G.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR, A.SIGN_META_CANCEL);
  return sdk(gov, "BROADCASTER").guard.cancelTimeLockExecutionWithMetaTx(m, { from: addr("BROADCASTER") });
}
async function oneSig(who: Who, fn: "agentSwap" | "pause", params: Hex) {
  const m = await signNew(
    gov,
    who,
    { requester: addr(who), target: vault, value: 0n, gasLimit: 800_000n, operationType: opTypes[fn], executionSelector: SEL[fn], executionParams: params },
    G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
  );
  return sdk(gov, "BROADCASTER").guard.requestAndApproveExecution(m, { from: addr("BROADCASTER") });
}

// ── A. Small payment: REQUESTER requests on-chain → FAST_APPROVER signs → broadcaster submits
console.log("\nA. pay 2 USDC (SIGNED path)");
const before = await bal(d.USDC, addr("SUPPLIER"));
const txA = await request("REQUESTER", "pay", 2_000_000n);
const oA = await outcomes("approver signs, broadcaster submits", (await signedApprove("APPROVER", txA)).hash);
results.A_pay = { txId: txA, status: oA[0]?.statusName, supplierGot: (await bal(d.USDC, addr("SUPPLIER"))) - before };
console.log(results.A_pay);

// ── B. Vault rejects (above fastCap 5 USDC): outer tx succeeds, inner record FAILED, reason decoded
console.log("\nB. pay 6 USDC (> fastCap) → vault rejects");
const txB = await request("REQUESTER", "pay", 6_000_000n);
const oB = await outcomes("approve", (await signedApprove("APPROVER", txB)).hash);
results.B_failed = { txId: txB, status: oB[0]?.statusName, vaultReason: oB[0]?.vaultReason };
console.log(results.B_failed);

// ── C. payLarge is DELAY_ONLY: no signed approval, no early approval; VETOER signed cancel works
console.log("\nC. payLarge 6 USDC (DELAY_ONLY) + veto");
const txC = await request("OWNER", "payLarge", 6_000_000n, 72n * 3600n);
results.C_signedApproveBlocked = await expectFail("FAST_APPROVER signed approve on payLarge", () => signedApprove("APPROVER", txC));
results.C_ownerSignedApproveBlocked = await expectFail("even OWNER signed approve on payLarge", () => signedApprove("OWNER", txC));
results.C_earlyApproveBlocked = await expectFail("owner on-chain approve before 24h", () => sdk(gov, "OWNER").guard.approveTimeLockExecution(txC, { from: addr("OWNER") }));
const oC = await outcomes("VETOER signed cancel (veto), broadcaster submits", (await signedCancel("VETOER", txC)).hash);
results.C_veto = { txId: txC, status: oC[0]?.statusName };
console.log(results.C_veto);

// ── D. Role boundaries
console.log("\nD. role boundaries");
const txD = await request("REQUESTER", "pay", 1_000_000n);
results.D_requesterCantApprove = await expectFail("REQUESTER signs approve of its own pay", () => signedApprove("REQUESTER", txD));
results.D_agentCantApprove = await expectFail("AGENT signs approve of a pay", () => signedApprove("AGENT", txD));
results.D_approverCantRequest = await expectFail("FAST_APPROVER requests a pay", () => request("APPROVER", "pay", 1_000_000n));
await outcomes("clean up: VETOER cancels the pending pay", (await signedCancel("VETOER", txD)).hash);

// ── E. Agent one-signature swap: 1 USDC → OpenUSD, output stays in the vault
console.log("\nE. agentSwap 1 USDC → OpenUSD (AI_AGENT one-sig)");
const stable = (st.vaultConfigPools as any[])[2].key;
const usdcIs0 = stable.currency0.toLowerCase() === d.USDC.toLowerCase();
const ousdBefore = await bal(d.OpenUSD, vault);
const swapParams = encodeAbiParameters(SWAP, [rid("swap"), stable, usdcIs0, 1_000_000n, (await nowSec()) + 600n]);
const oE = await outcomes("agent signs, broadcaster submits", (await oneSig("AGENT", "agentSwap", swapParams)).hash);
results.E_agentSwap = { status: oE[0]?.statusName, reason: oE[0]?.vaultReason, vaultOpenUsdGained: (await bal(d.OpenUSD, vault)) - ousdBefore };
console.log(results.E_agentSwap);
results.E_agentCantPause = await expectFail("AGENT one-sig pause (not its role)", () => oneSig("AGENT", "pause", "0x"));

// ── F. Cut the agent off: REVOKE_WALLET (instant), then its one-sig swap is refused
console.log("\nF. revoke AI_AGENT wallet");
const { signNew: _s, ...rest } = { signNew };
const defs = "0xeBF95EA80E5A5576f49b1458bAbbe5694E01C895" as Address; // RuntimeRBACDefinitions (catalog)
const revoke = await signNew(
  gov,
  "OWNER",
  {
    requester: addr("OWNER"),
    target: gov,
    value: 0n,
    gasLimit: 2_000_000n,
    operationType: ROPS.ROLE_CONFIG_BATCH,
    executionSelector: RR.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
    executionParams: roleConfigBatchExecutionParams(publicClient as any, defs, [
      { actionType: RA.REVOKE_WALLET, data: encodeRevokeWallet(publicClient as any, defs, roleHash("AI_AGENT"), addr("AGENT")) },
    ] as any),
  },
  RR.ROLE_CONFIG_BATCH_META_SELECTOR,
);
await outcomes("owner signs REVOKE_WALLET", (await sdk(gov, "BROADCASTER").rbac.roleConfigBatchRequestAndApprove(revoke, { from: addr("BROADCASTER") })).hash);
const swap2 = encodeAbiParameters(SWAP, [rid("swap2"), stable, usdcIs0, 500_000n, (await nowSec()) + 600n]);
results.F_revokedAgentBlocked = await expectFail("revoked AGENT one-sig agentSwap", () => oneSig("AGENT", "agentSwap", swap2));

// ── G. GUARDIAN (the RECOVERY wallet) pauses the vault with one signature
console.log("\nG. GUARDIAN (recovery wallet) pauses");
const oG = await outcomes("recovery signs pause, broadcaster submits", (await oneSig("RECOVERY", "pause", "0x")).hash);
const paused = await publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "paused" });
results.G_pause = { status: oG[0]?.statusName, paused };
console.log(results.G_pause);

save({ flowResults: results, signerNonces: Object.fromEntries(await Promise.all((["OWNER", "APPROVER", "VETOER", "AGENT", "RECOVERY"] as Who[]).map(async (w) => [w, await sdk(gov, "OWNER").guard.getSignerNonce(addr(w))]))) });
console.log("\nsaved to out/state.json");
