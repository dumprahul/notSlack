// Vault-side helpers: InitConfig types, §7.1 default limits, pool keys, call encoding.
import {
  encodeAbiParameters,
  encodeFunctionData,
  parseUnits,
  toHex,
  keccak256,
  toBytes,
  zeroAddress,
  type Address,
  type ContractFunctionArgs,
  type Hex,
} from "viem";
import { BusinessTreasuryAbi } from "./abi/BusinessTreasury.ts";
import { BusinessFactoryAbi } from "./abi/BusinessFactory.ts";
import { NOTSLACK, TOKENS, DECIMALS, type TokenSymbol } from "./constants.ts";
import type { VaultFn } from "./functions.ts";

export type InitConfig = ContractFunctionArgs<typeof BusinessFactoryAbi, "nonpayable", "createBusiness">[1];
export type TokenPolicy = InitConfig["tokens"][number]["policy"];
export type PoolKey = InitConfig["pools"][number]["key"];
export type VaultArgs<F extends VaultFn> = ContractFunctionArgs<typeof BusinessTreasuryAbi, "nonpayable" | "payable", F>;

/** Spec §7.1 defaults in whole units. OpenUSD replaces USDT on testnet. */
const DEFAULTS_UNITS = {
  stable: { fastCap: "500", dailyLimit: "5000", agentCap: "200", agentDailyLimit: "1000", autoCap: "100", autoDailyLimit: "300", swapCap: "1000", dailySwapLimit: "10000", agentSwapCap: "200", agentDailySwapLimit: "1000" },
  eth: { fastCap: "0.2", dailyLimit: "2", agentCap: "0.08", agentDailyLimit: "0.4", autoCap: "0.04", autoDailyLimit: "0.12", swapCap: "0.4", dailySwapLimit: "4", agentSwapCap: "0.08", agentDailySwapLimit: "0.4" },
} as const;

/** Default policy for a token; pass `scale` < 1 (e.g. 0.01) for small testnet balances. */
export function defaultPolicy(symbol: TokenSymbol, scale = 1): TokenPolicy {
  const u = symbol === "ETH" ? DEFAULTS_UNITS.eth : DEFAULTS_UNITS.stable;
  const dec = DECIMALS[symbol];
  const v = (s: string) => (parseUnits(s, dec) * BigInt(Math.round(scale * 1e6))) / 1_000_000n;
  return {
    enabled: true,
    fastCap: v(u.fastCap),
    dailyLimit: v(u.dailyLimit),
    agentCap: v(u.agentCap),
    agentDailyLimit: v(u.agentDailyLimit),
    autoCap: v(u.autoCap),
    autoDailyLimit: v(u.autoDailyLimit),
    swapCap: v(u.swapCap),
    dailySwapLimit: v(u.dailySwapLimit),
    agentSwapCap: v(u.agentSwapCap),
    agentDailySwapLimit: v(u.agentDailySwapLimit),
  };
}

export function poolKey(a: Address, b: Address, fee: number, tickSpacing: number, hooks: Address = zeroAddress): PoolKey {
  const [currency0, currency1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  return { currency0, currency1, fee, tickSpacing, hooks };
}

/** v4 PoolId = keccak256(abi.encode(PoolKey)): what the vault's allowedPool / agentPool mappings are keyed by. */
export function poolId(k: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks],
    ),
  );
}

/**
 * Our seeded pools (contracts/script/Config.sol), guarded by TreasuryGuardHook: only our adapter can swap,
 * the pool must be within 1.5% of Chainlink, $250k per swap, one agent swap per vault per minute.
 * New vaults allow these. ETH/USDC uses spacing 15 (the public spacing-10 pool is mispriced).
 */
export const POOLS = {
  ETH_USDC: poolKey(TOKENS.ETH, TOKENS.USDC, 500, 15, NOTSLACK.TreasuryGuardHook),
  ETH_OpenUSD: poolKey(TOKENS.ETH, TOKENS.OpenUSD, 500, 10, NOTSLACK.TreasuryGuardHook),
  USDC_OpenUSD: poolKey(TOKENS.USDC, TOKENS.OpenUSD, 100, 1, NOTSLACK.TreasuryGuardHook),
} as const;

/** The same pairs without a hook: the pools vaults from NOTSLACK_V1.BusinessFactory allow. */
export const PLAIN_POOLS = {
  ETH_USDC: poolKey(TOKENS.ETH, TOKENS.USDC, 500, 15),
  ETH_OpenUSD: poolKey(TOKENS.ETH, TOKENS.OpenUSD, 500, 10),
  USDC_OpenUSD: poolKey(TOKENS.USDC, TOKENS.OpenUSD, 100, 1),
} as const;

export interface BusinessSetup {
  tokens?: TokenSymbol[];
  policies?: Partial<Record<TokenSymbol, TokenPolicy>>;
  suppliers: Address[];
  autoPay?: { supplier: Address; token: TokenSymbol; monthlyCap: bigint }[];
  autoPayEnabled?: boolean;
  pools?: { key: PoolKey; staff: boolean; agent: boolean }[];
  maxSlippageBps?: number;
  maxAgentSwapsPerDay?: number;
}

/** Spec §9 step 2 → the InitConfig the factory takes. */
export function buildInitConfig(s: BusinessSetup): InitConfig {
  const tokens = s.tokens ?? (["USDC", "OpenUSD", "ETH"] as TokenSymbol[]);
  return {
    adapter: NOTSLACK.UniswapV4Adapter,
    maxSlippageBps: s.maxSlippageBps ?? 50,
    maxAgentSwapsPerDay: s.maxAgentSwapsPerDay ?? 10,
    autoPayEnabled: s.autoPayEnabled ?? (s.autoPay?.length ?? 0) > 0,
    tokens: tokens.map((t) => ({ token: TOKENS[t], policy: s.policies?.[t] ?? defaultPolicy(t) })),
    suppliers: s.suppliers,
    autoPay: (s.autoPay ?? []).map((a) => ({ supplier: a.supplier, token: TOKENS[a.token], monthlyCap: a.monthlyCap })),
    pools: s.pools ?? Object.values(POOLS).map((key) => ({ key, staff: true, agent: true })),
  };
}

/** bytes32 business id from a slug ("nimbus-labs"), right-padded like Solidity's bytes32("..."). */
export const businessId = (slug: string): Hex => {
  if (new TextEncoder().encode(slug).length > 32) throw new Error("business slug longer than 32 bytes");
  return toHex(slug, { size: 32 });
};
/** bytes32 request id (the vault's replay key) = keccak256 of the backend's request key. */
export const requestId = (key: string): Hex => keccak256(toBytes(key));

/** Execution params for Bloxchain = ABI-encoded args WITHOUT the 4-byte selector. */
const stripSelector = (data: Hex): Hex => `0x${data.slice(10)}`;
export function vaultParams<F extends VaultFn>(fn: F, args: VaultArgs<F>): Hex {
  return stripSelector(encodeFunctionData({ abi: BusinessTreasuryAbi, functionName: fn, args } as any));
}
export function createBusinessParams(id: Hex, cfg: InitConfig): Hex {
  return stripSelector(encodeFunctionData({ abi: BusinessFactoryAbi, functionName: "createBusiness", args: [id, cfg] }));
}

/** Inner gas budget per function (what the vault call may burn when the record executes). */
export const EXEC_GAS: Record<VaultFn | "createBusiness", bigint> = {
  createBusiness: 3_500_000n,
  pay: 500_000n,
  agentPay: 500_000n,
  payLarge: 500_000n,
  agentAutoPay: 500_000n,
  swap: 1_200_000n,
  agentSwap: 1_200_000n,
  pause: 200_000n,
  unpause: 200_000n,
  setTokenPolicy: 500_000n,
  setRecipient: 300_000n,
  setAutoPay: 300_000n,
  setPool: 300_000n,
  setAdapter: 300_000n,
  setSwapParams: 300_000n,
};
