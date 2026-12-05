// notSlack's governed functions as Bloxchain sees them (spec §7, §12.2).
// Selectors and signatures come from the compiled ABI, so they can't drift from the contracts.
import { keccak256, toBytes, toFunctionSelector, toFunctionSignature, type Hex } from "viem";
import { TxAction as A } from "@bloxchain/sdk";
import { BusinessTreasuryAbi } from "./abi/BusinessTreasury.ts";
import { BusinessFactoryAbi } from "./abi/BusinessFactory.ts";

// ---------------------------------------------------------------- action sets (§12.2)
/** payLarge, setters, unpause: request → 24h → on-chain approve. Vetoable on-chain or by signature. No signed approval. */
export const DELAY_ONLY = [
  A.EXECUTE_TIME_DELAY_REQUEST,
  A.EXECUTE_TIME_DELAY_APPROVE,
  A.EXECUTE_TIME_DELAY_CANCEL,
  A.SIGN_META_CANCEL,
  A.EXECUTE_META_CANCEL,
] as const;
/** pay, agentPay, swap: on-chain request → one signed approval (approver) → broadcaster. */
export const SIGNED = [
  A.EXECUTE_TIME_DELAY_REQUEST,
  A.EXECUTE_TIME_DELAY_CANCEL,
  A.SIGN_META_APPROVE,
  A.EXECUTE_META_APPROVE,
  A.SIGN_META_CANCEL,
  A.EXECUTE_META_CANCEL,
] as const;
/** agentSwap, agentAutoPay, pause, createBusiness: one signature, broadcaster submits, no wait. */
export const ONE_SIG = [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE] as const;

export type Path = "DELAY_ONLY" | "SIGNED" | "ONE_SIG";
export const PATH_ACTIONS: Record<Path, readonly A[]> = { DELAY_ONLY, SIGNED, ONE_SIG };

// ---------------------------------------------------------------- the registry
export const VAULT_FNS = [
  "pay",
  "agentPay",
  "payLarge",
  "agentAutoPay",
  "swap",
  "agentSwap",
  "pause",
  "unpause",
  "setTokenPolicy",
  "setRecipient",
  "setAutoPay",
  "setPool",
  "setAdapter",
  "setSwapParams",
] as const;
export type VaultFn = (typeof VAULT_FNS)[number];
export type GovFn = VaultFn | "createBusiness";

export const SETTERS = ["setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setAdapter", "setSwapParams"] as const satisfies readonly VaultFn[];

export const PATH: Record<GovFn, Path> = {
  createBusiness: "ONE_SIG",
  pay: "SIGNED",
  agentPay: "SIGNED",
  swap: "SIGNED",
  payLarge: "DELAY_ONLY",
  unpause: "DELAY_ONLY",
  setTokenPolicy: "DELAY_ONLY",
  setRecipient: "DELAY_ONLY",
  setAutoPay: "DELAY_ONLY",
  setPool: "DELAY_ONLY",
  setAdapter: "DELAY_ONLY",
  setSwapParams: "DELAY_ONLY",
  agentAutoPay: "ONE_SIG",
  agentSwap: "ONE_SIG",
  pause: "ONE_SIG",
};

const OP_SUFFIX: Record<GovFn, string> = {
  createBusiness: "CREATE_BUSINESS",
  pay: "PAY",
  agentPay: "AGENT_PAY",
  payLarge: "PAY_LARGE",
  agentAutoPay: "AUTO_PAY",
  swap: "SWAP",
  agentSwap: "AGENT_SWAP",
  pause: "PAUSE",
  unpause: "UNPAUSE",
  setTokenPolicy: "SET_TOKEN_POLICY",
  setRecipient: "SET_RECIPIENT",
  setAutoPay: "SET_AUTO_PAY",
  setPool: "SET_POOL",
  setAdapter: "SET_ADAPTER",
  setSwapParams: "SET_SWAP_PARAMS",
};
/**
 * Operation names. Must stay equal to what the spike registered on its account
 * (NOTSLACK_PAY, NOTSLACK_PAY_LARGE, NOTSLACK_AGENT_SWAP, NOTSLACK_PAUSE, NOTSLACK_CREATE_BUSINESS).
 */
export const OP_NAME = Object.fromEntries(Object.entries(OP_SUFFIX).map(([k, v]) => [k, `NOTSLACK_${v}`])) as Record<GovFn, string>;
/** Bloxchain operation type = keccak256(operation name) (checked against the live schema in the spike). */
export const OP_TYPE = Object.fromEntries(Object.entries(OP_NAME).map(([k, v]) => [k, keccak256(toBytes(v))])) as Record<GovFn, Hex>;

function abiFn(abi: readonly any[], name: string) {
  const items = abi.filter((a) => a.type === "function" && a.name === name);
  if (items.length !== 1) throw new Error(`expected exactly one ${name} in ABI, got ${items.length}`);
  return items[0];
}
const fnAbi = (fn: GovFn) => (fn === "createBusiness" ? abiFn(BusinessFactoryAbi, fn) : abiFn(BusinessTreasuryAbi, fn));

/** Canonical signature for REGISTER_FUNCTION, e.g. `pay(bytes32,address,address,uint256,bytes32,uint64)`. */
export const SIG = Object.fromEntries(
  (["createBusiness", ...VAULT_FNS] as GovFn[]).map((f) => [f, toFunctionSignature(fnAbi(f))]),
) as Record<GovFn, string>;
export const SEL = Object.fromEntries(
  (["createBusiness", ...VAULT_FNS] as GovFn[]).map((f) => [f, toFunctionSelector(fnAbi(f))]),
) as Record<GovFn, Hex>;

export const actionsOf = (fn: GovFn): readonly A[] => PATH_ACTIONS[PATH[fn]];
export const bitmap = (actions: readonly number[]): number => actions.reduce((b, a) => b | (1 << a), 0);
export const hasBit = (bm: number | bigint, a: number) => (BigInt(bm) & (1n << BigInt(a))) !== 0n;

/** TxAction number → name (TxAction is a const object in the SDK, so no reverse mapping). */
export const ACTION_NAME: Record<number, string> = Object.fromEntries(Object.entries(A).map(([k, v]) => [v, k]));
