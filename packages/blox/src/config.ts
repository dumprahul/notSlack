// Guard config (onboarding step 4) and role config (step 7) as batches the owner signs.
//
// Every builder diffs against what's already on-chain, so a half-applied setup can be resumed by running it
// again. Batches are split by GAS, not by MAX_BATCH_SIZE (200): the spike measured ~500k gas per guard action
// and ~370k per role action against a 16.7M per-tx cap, so a full setup is 2–3 owner signatures, not one.
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import {
  GuardConfigActionType as GA,
  RoleConfigActionType as RA,
  encodeRegisterFunction,
  encodeAddTargetToWhitelist,
  encodeCreateRole,
  encodeAddWallet,
  encodeAddFunctionToRole,
  guardConfigBatchExecutionParams,
  roleConfigBatchExecutionParams,
} from "@bloxchain/sdk";
import { BLOX, BATCH_OPS, HANDLER } from "./constants.ts";
import { OP_NAME, SEL, SIG, VAULT_FNS, actionsOf, bitmap, type GovFn } from "./functions.ts";
import { roleModel, type Org } from "./roles.ts";
import type { BloxReader } from "./reader.ts";

export interface ConfigAction {
  actionType: number;
  data: Hex;
  /** Human-readable, for the portal's review screen and logs. */
  label: string;
}
export interface ConfigBatch {
  kind: "guard" | "role";
  actions: ConfigAction[];
  /** Inner gas budget for the batch execution (GAS_ENVELOPE's 1M is far too small). */
  gasLimit: bigint;
  /** Bloxchain execution params for the batch (what the owner signs). */
  executionParams: Hex;
  executionSelector: Hex;
  metaSelector: Hex;
  operationType: Hex;
}

/** Per-action gas estimates. Measured live: guard ~620k/action (19 actions = 11.79M), role ~400k/action (25 actions = 9.97M). */
export const BATCH_GAS = {
  guardPerAction: 750_000n,
  rolePerAction: 500_000n,
  base: 400_000n,
  /** Max inner budget per batch; outerGas() adds 10% + 1.5M, staying under Base's 16,777,216 per-tx cap. */
  maxInner: 12_000_000n,
};

const NO_CLIENT = null as unknown as PublicClient; // SDK encoders ignore the client

export function splitByGas(kind: "guard" | "role", actions: ConfigAction[]): ConfigBatch[] {
  const per = kind === "guard" ? BATCH_GAS.guardPerAction : BATCH_GAS.rolePerAction;
  const maxPer = Number((BATCH_GAS.maxInner - BATCH_GAS.base) / per);
  const out: ConfigBatch[] = [];
  for (let i = 0; i < actions.length; i += maxPer) {
    const chunk = actions.slice(i, i + maxPer);
    const raw = chunk.map(({ actionType, data }) => ({ actionType, data }));
    out.push({
      kind,
      actions: chunk,
      gasLimit: BATCH_GAS.base + per * BigInt(chunk.length),
      executionParams:
        kind === "guard"
          ? guardConfigBatchExecutionParams(NO_CLIENT, BLOX.guardDefinitions, raw as any)
          : roleConfigBatchExecutionParams(NO_CLIENT, BLOX.rbacDefinitions, raw as any),
      executionSelector: kind === "guard" ? HANDLER.guardBatchExecute : HANDLER.roleBatchExecute,
      metaSelector: kind === "guard" ? HANDLER.guardBatchMeta : HANDLER.roleBatchMeta,
      operationType: kind === "guard" ? BATCH_OPS.guard : BATCH_OPS.role,
    });
  }
  return out;
}

// ---------------------------------------------------------------- guard config (step 4)
export interface GuardTargets {
  factory: Address;
  /** factory.predictVault(gov): whitelisted before it has code (proven in the spike). */
  vault: Address;
}

/** All guard actions for a fresh account (no chain reads). */
export function guardActions(t: GuardTargets, skip: { registered?: Set<string>; whitelisted?: Map<string, Address[]> } = {}): ConfigAction[] {
  const actions: ConfigAction[] = [];
  const fns: GovFn[] = ["createBusiness", ...VAULT_FNS];
  for (const fn of fns) {
    if (skip.registered?.has(SEL[fn].toLowerCase())) continue;
    actions.push({
      actionType: GA.REGISTER_FUNCTION,
      data: encodeRegisterFunction(NO_CLIENT, BLOX.guardDefinitions, SIG[fn], OP_NAME[fn], actionsOf(fn) as any),
      label: `register ${fn} (${OP_NAME[fn]}) actions=[${actionsOf(fn).join(",")}]`,
    });
  }
  for (const fn of fns) {
    const target = getAddress(fn === "createBusiness" ? t.factory : t.vault);
    const cur = skip.whitelisted?.get(SEL[fn].toLowerCase()) ?? [];
    if (cur.some((a) => getAddress(a) === target)) continue;
    actions.push({
      actionType: GA.ADD_TARGET_TO_WHITELIST,
      data: encodeAddTargetToWhitelist(NO_CLIENT, BLOX.guardDefinitions, SEL[fn], target),
      label: `whitelist ${fn} → ${target}`,
    });
  }
  return actions;
}

/**
 * Guard batches still needed on `gov`. Throws if a function is registered with a different action set
 * (that needs a manual UNREGISTER + REGISTER, which we never do automatically).
 */
export async function planGuardConfig(reader: BloxReader, t: GuardTargets): Promise<ConfigBatch[]> {
  const registered = new Set((await reader.supportedFunctions()).map((s) => s.toLowerCase()));
  const whitelisted = new Map<string, Address[]>();
  for (const fn of ["createBusiness", ...VAULT_FNS] as GovFn[]) {
    const sel = SEL[fn].toLowerCase();
    if (!registered.has(sel)) continue;
    const schema = await reader.functionSchema(SEL[fn]);
    const want = bitmap(actionsOf(fn));
    if (Number(schema.supportedActionsBitmap) !== want)
      throw new Error(`${fn} is registered with actions bitmap ${schema.supportedActionsBitmap}, expected ${want}`);
    whitelisted.set(sel, await reader.whitelist(SEL[fn]));
  }
  return splitByGas("guard", guardActions(t, { registered, whitelisted }));
}

// ---------------------------------------------------------------- role config (step 7)
/** All role actions for the org (no chain reads). Order: create role → grants → wallets. */
export function roleActions(
  org: Org,
  existing: { roles?: Set<string>; wallets?: Map<string, Address[]>; perms?: Map<string, Map<string, number>> } = {},
): ConfigAction[] {
  const actions: ConfigAction[] = [];
  for (const role of roleModel(org)) {
    const key = role.hash.toLowerCase();
    if (!role.isProtected && !existing.roles?.has(key)) {
      actions.push({
        actionType: RA.CREATE_ROLE,
        data: encodeCreateRole(NO_CLIENT, BLOX.rbacDefinitions, role.name, role.maxWallets),
        label: `create role ${role.name} (max ${role.maxWallets})`,
      });
    }
    const perms = existing.perms?.get(key);
    for (const g of role.grants) {
      const have = perms?.get(g.selector.toLowerCase());
      const want = bitmap(g.actions);
      if (have !== undefined) {
        if ((have & want) === want) continue;
        throw new Error(`${role.name} already has ${g.selector} with bitmap ${have}; expected ⊇ ${want}. Remove it first.`);
      }
      actions.push({
        actionType: RA.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(NO_CLIENT, BLOX.rbacDefinitions, role.hash, {
          functionSelector: g.selector,
          grantedActionsBitmap: want,
          handlerForSelectors: g.handlerFor,
        } as any),
        label: `${role.name} ← ${g.selector} actions=[${g.actions.join(",")}]`,
      });
    }
    const have = new Set((existing.wallets?.get(key) ?? []).map((a) => getAddress(a)));
    for (const w of role.wallets) {
      if (have.has(w)) continue;
      actions.push({
        actionType: RA.ADD_WALLET,
        data: encodeAddWallet(NO_CLIENT, BLOX.rbacDefinitions, role.hash, w),
        label: `${role.name} + wallet ${w}`,
      });
    }
  }
  return actions;
}

/** Role batches still needed on `gov`. */
export async function planRoleConfig(reader: BloxReader, org: Org): Promise<ConfigBatch[]> {
  const roles = new Set((await reader.supportedRoles()).map((h) => h.toLowerCase()));
  const wallets = new Map<string, Address[]>();
  const perms = new Map<string, Map<string, number>>();
  for (const role of roleModel(org)) {
    const key = role.hash.toLowerCase();
    if (!roles.has(key)) continue;
    wallets.set(key, role.isProtected ? [] : await reader.roleWallets(role.hash));
    const m = new Map<string, number>();
    for (const p of await reader.rolePermissions(role.hash)) m.set(p.selector.toLowerCase(), p.bitmap);
    perms.set(key, m);
  }
  return splitByGas("role", roleActions(org, { roles, wallets, perms }));
}
