// Chain, addresses, role hashes, handler selectors (spec §12.1).
// Bloxchain catalog addresses are resolved from @bloxchain/contracts at runtime — never hard-coded.
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import { keccak256, toBytes, zeroAddress, type Address, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS as G,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RR,
  GUARD_CONTROLLER_OPERATION_TYPES,
  RUNTIME_RBAC_OPERATION_TYPES,
  TxAction,
  resolveOfficialNetwork,
  getOfficialAddress,
  getOfficialBasicMint,
  basicFactorySendGasLimit,
} from "@bloxchain/sdk";

export { TxAction };
export const CHAIN = baseSepolia; // 84532

/**
 * Our contracts on Base Sepolia (contracts/deployments/84532.json, checked by test/blox.test.ts).
 * The guarded stack: vaults from this factory trade through TreasuryGuardHook pools.
 */
export const NOTSLACK = {
  OpenUSD: "0xdDEceb3220912d2cB1caF8b5EdC96b028B41AA55",
  StableOracle: "0xABD5E808B125d9DBB49b70e5c609a9fDab99d61B",
  OracleRouter: "0xaBadAf7Fae32eC3A1629104EeA51b4dbC5a32B42",
  BusinessTreasuryImpl: "0x85a7E649234C4F0032B5FEE5C6D2bFbaC56E8c54",
  BusinessFactory: "0xF2eB1BF57A4C9e589aDd50237eCF445C729669E5",
  UniswapV4Adapter: "0x1FE968181882D1857053D74DD642852B80C0A96F",
  TreasuryGuardHook: "0x844895857149E9AC5Dd9D436659CF608280F90c0",
  PoolSeeder: "0x83Faf97dc94733AaF9446bB01b01E2fdcc941c13",
} as const satisfies Record<string, Address>;

/**
 * The first (pre-hook) stack. Vaults it created keep working on its adapter and the plain pools;
 * the JSON keeps them with a "V1" suffix.
 */
export const NOTSLACK_V1 = {
  BusinessTreasuryImpl: "0x66BeeAbe7666C380587e28458b1D4fe84CD56b28",
  BusinessFactory: "0x10b9E662F2da3e8CBfA76c9CD07e5Ad2CDF85864",
  UniswapV4Adapter: "0xca3a47DeBf9ce04dCb0C912a1aC2c29beB85F09b",
  PoolSeeder: "0x63669aF61461c16AB9aF25FBd67Db832E99EfDe4",
} as const satisfies Record<string, Address>;

/** The only three assets the factory accepts. ETH is native (address(0)). */
export const TOKENS = {
  USDC: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  OpenUSD: NOTSLACK.OpenUSD,
  ETH: zeroAddress,
} as const satisfies Record<string, Address>;
export type TokenSymbol = keyof typeof TOKENS;
export const DECIMALS: Record<TokenSymbol, number> = { USDC: 6, OpenUSD: 6, ETH: 18 };

export const V4 = {
  poolManager: "0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408",
  stateView: "0x571291b572ed32ce6751a2Cb2486EbEe8DEfB9B4",
} as const satisfies Record<string, Address>;

// ---------------------------------------------------------------- Bloxchain catalog (createx-v1.1.0)
const network = resolveOfficialNetwork(official as any, CHAIN.id);
export const BLOX = {
  basicFactory: getOfficialBasicMint(network).factory as Address,
  basicFactorySendGas: basicFactorySendGasLimit(network) as bigint,
  guardDefinitions: getOfficialAddress(network, "GuardControllerDefinitions" as any) as Address,
  rbacDefinitions: getOfficialAddress(network, "RuntimeRBACDefinitions" as any) as Address,
};

// ---------------------------------------------------------------- roles
/** keccak256(name). Do NOT use the SDK's `ROLES` constants: in sdk 2.0.2 they are double-encoded. */
export const roleHash = (name: string): Hex => keccak256(toBytes(name));
export const PROTECTED_ROLES = {
  OWNER: roleHash("OWNER_ROLE"),
  BROADCASTER: roleHash("BROADCASTER_ROLE"),
  RECOVERY: roleHash("RECOVERY_ROLE"),
} as const;

// ---------------------------------------------------------------- GuardController / RBAC handlers
/** The GuardController entry points a wallet calls; each custom role needs a "gate" on the one it uses. */
export const HANDLER = {
  executeWithTimeLock: G.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex, // 0xe85b3c5e  on-chain request
  approveTimeLock: G.APPROVE_TIMELOCK_EXECUTION_SELECTOR as Hex, // 0x805f14ab  on-chain approve after delay
  cancelTimeLock: G.CANCEL_TIMELOCK_EXECUTION_SELECTOR as Hex, // 0x97b292fa  on-chain cancel
  approveMeta: G.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex, // 0x532abced  signed approve
  cancelMeta: G.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR as Hex, // 0x4420bbdc  signed cancel (veto)
  requestAndApprove: G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, // 0xde0df793  one signature
  guardBatchMeta: G.GUARD_CONFIG_BATCH_META_SELECTOR as Hex,
  guardBatchExecute: G.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex,
  roleBatchMeta: RR.ROLE_CONFIG_BATCH_META_SELECTOR as Hex,
  roleBatchExecute: RR.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex,
} as const;

export const BATCH_OPS = {
  guard: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH as Hex,
  role: RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH as Hex,
};

/** Default time lock for a notSlack account (spec §9 step 3). One period for the whole account: every delayed path. */
export const TIME_LOCK_SEC = 86_400n;
/** Bloxchain BasicAccount bounds: 1 to 90 days. */
export const TIME_LOCK_BOUNDS = { min: 86_400n, max: 90n * 86_400n } as const;
/** Throws unless `sec` is a time lock Bloxchain accepts. */
export function checkTimeLock(sec: bigint): bigint {
  if (sec < TIME_LOCK_BOUNDS.min || sec > TIME_LOCK_BOUNDS.max) throw new RangeError(`time lock must be 1 to 90 days, got ${sec}s`);
  return sec;
}
/** "86400" → "24h", "172800" → "2 days", "90000" → "25h". */
export function formatTimeLock(sec: bigint): string {
  if (sec % 86_400n === 0n && sec > 86_400n) return `${sec / 86_400n} days`;
  if (sec % 3_600n === 0n) return `${sec / 3_600n}h`;
  return `${sec}s`;
}
/** Signed meta-tx lifetimes. A signature can't be revoked before its deadline, so keep them short. */
export const TTL = { human: 600n, agent: 300n } as const;

/** Any viem public client (Base's OP-stack chain type differs from the generic `Chain`). */
export type ReadClient = import("viem").PublicClient<import("viem").Transport, any>;
