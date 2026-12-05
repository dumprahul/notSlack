// Pure routing rules (spec §10): which vault function a request becomes, which pool a swap uses,
// how long a request stays valid. No I/O here so every rule is unit-tested.
import { POOLS, TOKENS, type PoolKey, type TokenSymbol } from "@notslack/blox";
import { Rejected } from "./errors.ts";

export type ActorKind = "member" | "agent";
export type PayFn = "pay" | "payLarge" | "agentPay";

/** Staff: pay up to fastCap (one approver), payLarge above it (24h veto window). Agents: agentPay (human approves). */
export function pickPayFn(actor: ActorKind, amount: bigint, fastCap: bigint): PayFn {
  if (actor === "agent") return "agentPay";
  return amount > fastCap ? "payLarge" : "pay";
}

/** The seeded pool for a pair, and the swap direction. */
export function pickPool(tokenIn: TokenSymbol, tokenOut: TokenSymbol): { name: keyof typeof POOLS; key: PoolKey; zeroForOne: boolean } {
  if (tokenIn === tokenOut) throw new Rejected("SameToken", "swap needs two different tokens");
  const a = TOKENS[tokenIn].toLowerCase(), b = TOKENS[tokenOut].toLowerCase();
  for (const [name, key] of Object.entries(POOLS) as [keyof typeof POOLS, PoolKey][]) {
    const c0 = key.currency0.toLowerCase(), c1 = key.currency1.toLowerCase();
    if ((c0 === a && c1 === b) || (c0 === b && c1 === a)) return { name, key, zeroForOne: c0 === a };
  }
  throw new Rejected("PoolNotAllowed", `no pool for ${tokenIn} → ${tokenOut}`);
}

/**
 * Vault deadline per function, in seconds from now. Signed-path requests wait for a human; payLarge must
 * outlive the 24h time lock plus time for someone to press release; one-sig ops execute immediately.
 */
export const DEADLINE_SEC: Record<string, bigint> = {
  pay: 86_400n,
  agentPay: 86_400n,
  swap: 3_600n, // prices move: a staff swap left unapproved for an hour should be re-requested
  payLarge: 72n * 3_600n,
  agentAutoPay: 900n,
  agentSwap: 900n,
};

/** Who may do what, off-chain (Bloxchain enforces the same on-chain). */
export const ROLE_FOR = {
  requestPayment: { member: "REQUESTER", agent: "AI_AGENT" },
  swap: { member: "REQUESTER", agent: "AI_AGENT" },
  autoPay: { agent: "AI_AGENT" },
  approve: { member: "FAST_APPROVER" },
  reject: { member: "FAST_APPROVER" },
  veto: { member: "VETOER" },
  pause: { member: "GUARDIAN" },
} as const;

/** Signed-path functions get approve/reject; payLarge gets veto (DELAY_ONLY); one-sig ops have neither. */
export const APPROVABLE = new Set(["pay", "agentPay", "swap"]);
export const VETOABLE = new Set(["payLarge"]);
