// Vault reads and the pre-flight: before anything is signed, the exact vault call is simulated as 0xGov
// (eth_call with from = 0xGov). If the vault would revert, the request is refused with the vault's own
// error name (AboveFastCap, DailyLimit, NotSupplier …) instead of burning gas and an approver's click.
import { encodeFunctionData, type Address, type Hex } from "viem";
import { BusinessTreasuryAbi, TOKENS, decodeRevert, poolId, type PoolKey, type ReadClient, type TokenPolicy, type TokenSymbol, type VaultArgs, type VaultFn } from "@notslack/blox";
import { Rejected, reasonText } from "./errors.ts";

export const KIND = { PAY: 0, AGENT: 1, AUTO: 2, SWAP: 3, AGENT_SWAP: 4 } as const;

export function vaultReader(client: ReadClient, vault: Address) {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address: vault, abi: BusinessTreasuryAbi, functionName, args } as any) as Promise<T>;
  return {
    policy: (t: TokenSymbol) => read<TokenPolicy>("tokenPolicy", [TOKENS[t]]),
    balance: (t: TokenSymbol) => read<bigint>("balanceOf", [TOKENS[t]]),
    spentToday: (kind: number, t: TokenSymbol) => read<bigint>("spentToday", [kind, TOKENS[t]]),
    paused: () => read<boolean>("paused"),
    autoPayEnabled: () => read<boolean>("autoPayEnabled"),
    isSupplier: (a: Address) => read<boolean>("isSupplier", [a]),
    autoPayMonthlyCap: (a: Address, t: TokenSymbol) => read<bigint>("autoPayMonthlyCap", [a, TOKENS[t]]),
    invoicePaid: (ref: Hex) => read<boolean>("invoicePaid", [ref]),
    /** Staff swaps use allowedPool, agent swaps agentPool. */
    poolAllowed: (key: PoolKey, agent: boolean) => read<boolean>(agent ? "agentPool" : "allowedPool", [poolId(key)]),
    /** Auto-paid to `a` in the vault's current 30-day month (the period its monthly cap uses). */
    autoPaidThisMonth: async (a: Address, t: TokenSymbol) => {
      const month = (await client.getBlock()).timestamp / (30n * 86_400n);
      return read<bigint>("autoPaidInMonth", [a, TOKENS[t], month]);
    },
  };
}
export type VaultReader = ReturnType<typeof vaultReader>;

/** Simulate `fn(args)` on the vault as 0xGov. Throws Rejected(vaultErrorName) if it would revert. */
export async function preflight<F extends VaultFn>(client: ReadClient, gov: Address, vault: Address, fn: F, args: VaultArgs<F>): Promise<void> {
  const data = encodeFunctionData({ abi: BusinessTreasuryAbi, functionName: fn, args } as any);
  try {
    await client.call({ account: gov, to: vault, data });
  } catch (e) {
    const raw = revertData(e);
    if (raw === undefined) throw e; // RPC trouble, not a vault answer
    const d = decodeRevert(raw);
    throw new Rejected(d.name, reasonText(d.name), d.args);
  }
}

/** Walk viem's error chain for the revert bytes. */
export function revertData(e: unknown): Hex | undefined {
  for (let c: any = e; c; c = c.cause) {
    if (typeof c.data === "string" && c.data.startsWith("0x")) return c.data as Hex;
    if (typeof c.data?.data === "string") return c.data.data as Hex;
    if (c.name === "CallExecutionError" && c.details?.includes("revert") && !c.cause) return "0x";
  }
  return undefined;
}
