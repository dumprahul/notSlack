// Unsigned owner transactions. The owner signs with a passkey in the portal, never in our backend, so the
// Orchestrator only builds { to, data, gas } and later tracks the hash the portal reports.
//   request: executeWithTimeLock (setters, unpause: DELAY_ONLY, 24h)
//   release: approveTimeLockExecution after releaseTime     cancel: cancelTimeLockExecution
import { encodeFunctionData, type Address, type Hex } from "viem";
import { guardControllerAbi } from "@bloxchain/sdk/abi";
import { outerGas, type GuardedCall } from "./flows.ts";

export interface UnsignedTx {
  to: Address;
  data: Hex;
  value: bigint;
  /** Explicit outer gas: eth_estimateGas under-sizes guarded calls (see OUTER_GAS). */
  gas: bigint;
}

export function unsignedRequest(gov: Address, call: GuardedCall): UnsignedTx {
  const data = encodeFunctionData({
    abi: guardControllerAbi,
    functionName: "executeWithTimeLock",
    args: [call.target, call.value ?? 0n, call.selector, call.params, call.gasLimit, call.operationType],
  });
  return { to: gov, data, value: 0n, gas: 600_000n };
}
/** `innerGasLimit` = the record's params.gasLimit; the release executes the call, so it needs that much plus overhead. */
export function unsignedRelease(gov: Address, txId: bigint, innerGasLimit: bigint): UnsignedTx {
  return { to: gov, data: encodeFunctionData({ abi: guardControllerAbi, functionName: "approveTimeLockExecution", args: [txId] }), value: 0n, gas: outerGas(innerGasLimit) };
}
export function unsignedCancel(gov: Address, txId: bigint): UnsignedTx {
  return { to: gov, data: encodeFunctionData({ abi: guardControllerAbi, functionName: "cancelTimeLockExecution", args: [txId] }), value: 0n, gas: 400_000n };
}
