// TreasuryGuardHook: reads for services (limits, live pool deviation, agent cooldown) and GuardedSwap decoding.
// The hook itself enforces the rules inside the pool; these reads let the backend explain them before signing and
// record what a swap actually returned after it ran.
import { decodeEventLog, type Address, type Hex, type Log } from "viem";
import { NOTSLACK, type ReadClient } from "./constants.ts";
import { TreasuryGuardHookAbi } from "./abi/TreasuryGuardHook.ts";
import type { PoolKey } from "./vault.ts";

export interface GuardLimits {
  hook: Address;
  /** Pool price must be within this many bps of Chainlink before a vault swap. */
  maxDeviationBps: number;
  /** Max input value per swap, USD with 18 decimals. */
  maxSwapUsd: bigint;
  /** One agent swap per vault per this many seconds. */
  agentCooldownSec: bigint;
}

/** true when the pool is one of ours with the TreasuryGuardHook attached. */
export const isGuardedPool = (key: PoolKey, hook: Address = NOTSLACK.TreasuryGuardHook) => key.hooks.toLowerCase() === hook.toLowerCase();

export function guardReader(client: ReadClient, hook: Address = NOTSLACK.TreasuryGuardHook) {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address: hook, abi: TreasuryGuardHookAbi, functionName, args } as any) as Promise<T>;
  return {
    hook,
    limits: async (): Promise<GuardLimits> => {
      const [maxDeviationBps, maxSwapUsd, agentCooldownSec] = await Promise.all([
        read<number>("maxDeviationBps"),
        read<bigint>("maxSwapUsd"),
        read<bigint | number>("agentCooldownSec"),
      ]);
      // viem returns uint ≤ 48 bits as number: normalise.
      return { hook, maxDeviationBps: Number(maxDeviationBps), maxSwapUsd: BigInt(maxSwapUsd), agentCooldownSec: BigInt(agentCooldownSec) };
    },
    /** Signed bps of the pool price vs Chainlink right now (negative = pool below the oracle). */
    deviationBps: async (key: PoolKey) => Number(await read<bigint | number>("deviationBps", [key])),
    /** USD value (18 decimals) the hook assigns to `amount` of `token`. */
    usdValue: (token: Address, amount: bigint) => read<bigint>("usdValue", [token, amount]),
    /** When the vault's agent may swap again (unix seconds); 0 = never swapped. */
    agentReadyAt: async (vault: Address) => {
      const [last, cooldown] = (await Promise.all([read<bigint | number>("lastAgentSwapAt", [vault]), read<bigint | number>("agentCooldownSec")])).map(BigInt);
      return last === 0n ? 0n : last! + cooldown!;
    },
  };
}
export type GuardReader = ReturnType<typeof guardReader>;

export interface GuardedSwap {
  vault: Address;
  poolId: Hex;
  byAgent: boolean;
  amountIn: bigint;
  amountOut: bigint;
  tickAfter: number;
}

/** GuardedSwap events emitted by `hook` in a set of logs (a tx receipt), optionally for one vault only. */
export function decodeGuardedSwaps(logs: readonly Log[], opts: { hook?: Address; vault?: Address } = {}): GuardedSwap[] {
  const hook = (opts.hook ?? NOTSLACK.TreasuryGuardHook).toLowerCase();
  const out: GuardedSwap[] = [];
  for (const l of logs) {
    if (l.address.toLowerCase() !== hook) continue;
    try {
      const e = decodeEventLog({ abi: TreasuryGuardHookAbi, data: l.data, topics: l.topics as any });
      if (e.eventName !== "GuardedSwap") continue;
      const a = e.args as unknown as GuardedSwap;
      if (opts.vault && a.vault.toLowerCase() !== opts.vault.toLowerCase()) continue;
      out.push({ vault: a.vault, poolId: a.poolId, byAgent: a.byAgent, amountIn: BigInt(a.amountIn), amountOut: BigInt(a.amountOut), tickAfter: Number(a.tickAfter) });
    } catch {
      // another event from the hook (Wired)
    }
  }
  return out;
}
