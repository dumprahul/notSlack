// Pure routing rules (spec §10): which vault function a request becomes, which pool a swap uses,
// how long a request stays valid. No I/O here so every rule is unit-tested.
import { PATH, PLAIN_POOLS, POOLS, TOKENS, VAULT_FNS, type PoolKey, type TokenSymbol } from "@notslack/blox";
import { Rejected } from "./errors.ts";

export type ActorKind = "member" | "agent";
export type PayFn = "pay" | "payLarge" | "agentPay";

/** Staff: pay up to fastCap (one approver), payLarge above it (veto window = the account time lock). Agents: agentPay (human approves). */
export function pickPayFn(actor: ActorKind, amount: bigint, fastCap: bigint): PayFn {
  if (actor === "agent") return "agentPay";
  return amount > fastCap ? "payLarge" : "pay";
}

export interface PoolChoice {
  name: keyof typeof POOLS;
  key: PoolKey;
  zeroForOne: boolean;
  /** true = TreasuryGuardHook pool. */
  guarded: boolean;
}

/**
 * Pools for a pair, best first: the TreasuryGuardHook pool, then the plain pool (vaults from the V1 factory
 * only allow plain pools). The orchestrator uses the first one the vault allows.
 */
export function poolCandidates(tokenIn: TokenSymbol, tokenOut: TokenSymbol): PoolChoice[] {
  if (tokenIn === tokenOut) throw new Rejected("SameToken", "swap needs two different tokens");
  const a = TOKENS[tokenIn].toLowerCase(), b = TOKENS[tokenOut].toLowerCase();
  const out: PoolChoice[] = [];
  for (const [set, guarded] of [[POOLS, true], [PLAIN_POOLS, false]] as const) {
    for (const [name, key] of Object.entries(set) as [keyof typeof POOLS, PoolKey][]) {
      const c0 = key.currency0.toLowerCase(), c1 = key.currency1.toLowerCase();
      if ((c0 === a && c1 === b) || (c0 === b && c1 === a)) out.push({ name, key, zeroForOne: c0 === a, guarded });
    }
  }
  if (!out.length) throw new Rejected("PoolNotAllowed", `no pool for ${tokenIn} → ${tokenOut}`);
  return out;
}

/** The guarded pool for a pair (what new vaults use). */
export const pickPool = (tokenIn: TokenSymbol, tokenOut: TokenSymbol): PoolChoice => poolCandidates(tokenIn, tokenOut)[0]!;

/**
 * Vault deadline per function, in seconds from now. Signed-path requests wait for a human; one-sig ops
 * execute immediately. payLarge is not here: it must outlive the account's time lock (see `deadlineSec`).
 */
export const DEADLINE_SEC: Record<string, bigint> = {
  pay: 86_400n,
  agentPay: 86_400n,
  swap: 3_600n, // prices move: a staff swap left unapproved for an hour should be re-requested
  agentAutoPay: 900n,
  agentSwap: 900n,
};
/** After a time-locked request is releasable, the owner has this long to release it before the vault calls it Expired. */
export const RELEASE_GRACE_SEC = 48n * 3_600n;

/** Deadline for `fn`, given the account's time lock (one period for every delayed path, 1–90 days). */
export function deadlineSec(fn: string, timeLockSec: bigint): bigint {
  if (fn === "payLarge") return timeLockSec + RELEASE_GRACE_SEC;
  const d = DEADLINE_SEC[fn];
  if (d === undefined) throw new Error(`no deadline rule for ${fn}`);
  return d;
}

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

/** Signed-path functions get approve/reject; delay-only ones get veto; one-sig ops have neither. */
export const APPROVABLE = new Set(["pay", "agentPay", "swap"]);
/** Spec §8.1: VETOER cancels any delay-only request — payLarge, every setter, unpause (mirrors the on-chain role). */
export const VETOABLE = new Set<string>(VAULT_FNS.filter((fn) => PATH[fn] === "DELAY_ONLY"));
