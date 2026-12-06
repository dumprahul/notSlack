// Spec §9 step 9 / §12.9: read everything back from chain before anyone funds the vault.
// Returns a checklist (the portal renders it as ✅/❌); `ok` is true only when every check passes.
import { getAddress, isAddressEqual, type Address, type Hex } from "viem";
import type { ReadClient } from "./constants.ts";
import { TxAction as A } from "@bloxchain/sdk";
import { HANDLER, NOTSLACK, TIME_LOCK_SEC, TOKENS, formatTimeLock, type TokenSymbol } from "./constants.ts";
import { POOLS, poolId, type PoolKey } from "./vault.ts";
import { ACTION_NAME, OP_TYPE, SEL, VAULT_FNS, actionsOf, bitmap, hasBit, type GovFn } from "./functions.ts";
import { roleModel, type Org } from "./roles.ts";
import { BloxReader, type RolePermission } from "./reader.ts";
import { BusinessTreasuryAbi } from "./abi/BusinessTreasury.ts";

export interface Check {
  group: "account" | "guard" | "roles" | "matrix" | "vault";
  name: string;
  ok: boolean;
  detail?: string;
}
export interface ReadBackReport {
  ok: boolean;
  checks: Check[];
  failed: Check[];
}

/** Handler a wallet calls for each step it signs or sends (what its role's gate must cover). */
const HANDLER_FOR: Partial<Record<A, Hex>> = {
  [A.EXECUTE_TIME_DELAY_REQUEST]: HANDLER.executeWithTimeLock,
  [A.EXECUTE_TIME_DELAY_APPROVE]: HANDLER.approveTimeLock,
  [A.EXECUTE_TIME_DELAY_CANCEL]: HANDLER.cancelTimeLock,
  [A.SIGN_META_APPROVE]: HANDLER.approveMeta,
  [A.SIGN_META_CANCEL]: HANDLER.cancelMeta,
  [A.SIGN_META_REQUEST_AND_APPROVE]: HANDLER.requestAndApprove,
};

/**
 * Effective permission of `wallet` for step `action` on `fn`: some role of the wallet grants the step on the
 * function selector, and some role of the wallet gates the handler for that step. Mirrors the wiring the spike
 * proved; on-chain enforcement remains the source of truth.
 */
export async function can(reader: BloxReader, wallet: Address, fn: GovFn, action: A, cache = new Map<string, RolePermission[]>()) {
  const roles = await reader.walletRoles(wallet);
  const perms: RolePermission[] = [];
  for (const r of roles) {
    if (!cache.has(r)) cache.set(r, await reader.rolePermissions(r));
    perms.push(...cache.get(r)!);
  }
  const has = (sel: Hex, a: A) => perms.some((p) => p.selector.toLowerCase() === sel.toLowerCase() && hasBit(p.bitmap, a));
  const handler = HANDLER_FOR[action];
  return has(SEL[fn], action) && (!handler || has(handler, action));
}

export interface ReadBackInput {
  gov: Address;
  vault: Address;
  factory: Address;
  org: Org;
  /** Tokens that must be enabled in the vault (default: all three). */
  tokens?: TokenSymbol[];
  /** Reads go out as this wallet (default: org.owner). */
  readAs?: Address;
  /** The time lock the business chose at onboarding (default 24h). */
  timeLockSec?: bigint;
  /** Pools the vault must allow for staff swaps (default: the guarded POOLS, checked for the guarded factory only). */
  pools?: Record<string, PoolKey>;
}

export async function readBack(client: ReadClient, i: ReadBackInput): Promise<ReadBackReport> {
  const reader = new BloxReader(client, i.gov, i.readAs ?? i.org.owner);
  const checks: Check[] = [];
  const add = (group: Check["group"], name: string, ok: boolean, detail?: string) => checks.push({ group, name, ok, detail });
  const eq = (a: Address, b: Address) => isAddressEqual(a, b);

  // ── account
  const [owner, broadcasters, recovery, lock] = await Promise.all([reader.owner(), reader.broadcasters(), reader.recovery(), reader.timeLockSec()]);
  add("account", "owner", eq(owner, i.org.owner), owner);
  const missingB = i.org.broadcasters.filter((b) => !broadcasters.some((x) => eq(x, b)));
  add("account", "broadcasters", missingB.length === 0, `on-chain [${broadcasters.join(", ")}]${missingB.length ? ` missing [${missingB.join(", ")}]` : ""}`);
  add("account", "recovery", eq(recovery, i.org.recovery), recovery);
  const wantLock = i.timeLockSec ?? TIME_LOCK_SEC;
  add("account", `time lock ${formatTimeLock(wantLock)}`, lock === wantLock, `${lock}s`);

  // ── guard: every function registered with exactly its action set; whitelist = only the expected target
  for (const fn of ["createBusiness", ...VAULT_FNS] as GovFn[]) {
    let s;
    try {
      s = await reader.functionSchema(SEL[fn]);
    } catch {
      add("guard", `${fn} registered`, false, "not registered");
      continue;
    }
    const want = bitmap(actionsOf(fn));
    add("guard", `${fn} actions`, s.supportedActionsBitmap === want && s.operationType === OP_TYPE[fn], `bitmap ${s.supportedActionsBitmap} (want ${want}), op ${s.operationName}`);
    const wl = await reader.whitelist(SEL[fn]);
    const target = fn === "createBusiness" ? i.factory : i.vault;
    add("guard", `${fn} whitelist`, wl.length === 1 && eq(wl[0], target), `[${wl.join(", ")}]`);
  }

  // ── roles: every grant and wallet in the model is present
  for (const role of roleModel(i.org)) {
    let perms: RolePermission[];
    try {
      perms = await reader.rolePermissions(role.hash);
    } catch {
      add("roles", `${role.name} exists`, false);
      continue;
    }
    const missing = role.grants.filter((g) => {
      const p = perms.find((x) => x.selector.toLowerCase() === g.selector.toLowerCase());
      const want = bitmap(g.actions);
      return !p || (p.bitmap & want) !== want;
    });
    add("roles", `${role.name} grants (${role.grants.length})`, missing.length === 0, missing.length ? `missing ${missing.map((g) => g.selector).join(", ")}` : undefined);
    if (!role.isProtected) {
      const wallets = await reader.roleWallets(role.hash);
      const lacking = role.wallets.filter((w) => !wallets.some((x) => eq(x, w)));
      const extra = wallets.filter((w) => !role.wallets.some((x) => eq(x, w)));
      add("roles", `${role.name} wallets`, lacking.length === 0 && extra.length === 0, `on-chain ${wallets.length}${lacking.length ? `, missing [${lacking.join(", ")}]` : ""}${extra.length ? `, unexpected [${extra.join(", ")}]` : ""}`);
    }
  }

  // ── matrix spot checks (§12.9): what each kind of wallet can and cannot do
  const cache = new Map<string, RolePermission[]>();
  const expect = async (who: string, w: Address | undefined, fn: GovFn, a: A, want: boolean) => {
    if (!w) return;
    const got = await can(reader, w, fn, a, cache);
    add("matrix", `${who} ${want ? "can" : "cannot"} ${ACTION_NAME[a]} ${fn}`, got === want);
  };
  const o = i.org;
  await expect("approver", o.fastApprovers[0], "pay", A.SIGN_META_APPROVE, true);
  await expect("approver", o.fastApprovers[0], "payLarge", A.SIGN_META_APPROVE, false);
  await expect("approver", o.fastApprovers[0], "pay", A.EXECUTE_TIME_DELAY_REQUEST, false);
  await expect("requester", o.requesters[0], "pay", A.EXECUTE_TIME_DELAY_REQUEST, true);
  await expect("requester", o.requesters[0], "pay", A.SIGN_META_APPROVE, false);
  await expect("agent", o.agents[0], "agentSwap", A.SIGN_META_REQUEST_AND_APPROVE, true);
  await expect("agent", o.agents[0], "agentAutoPay", A.SIGN_META_REQUEST_AND_APPROVE, true);
  await expect("agent", o.agents[0], "agentPay", A.EXECUTE_TIME_DELAY_REQUEST, true);
  await expect("agent", o.agents[0], "pay", A.EXECUTE_TIME_DELAY_REQUEST, false);
  await expect("agent", o.agents[0], "pause", A.SIGN_META_REQUEST_AND_APPROVE, false);
  await expect("vetoer", o.vetoers[0], "payLarge", A.SIGN_META_CANCEL, true);
  // only a vetoer who isn't also a guardian (the Risk Agent is both by design, and guardians may pause)
  const pureVetoer = o.vetoers.find((v) => !o.guardians.some((g) => g.toLowerCase() === v.toLowerCase()));
  await expect("vetoer", pureVetoer, "pause", A.SIGN_META_REQUEST_AND_APPROVE, false);
  await expect("guardian", o.guardians[0], "pause", A.SIGN_META_REQUEST_AND_APPROVE, true);
  await expect("guardian", o.guardians[0], "unpause", A.EXECUTE_TIME_DELAY_REQUEST, false);
  await expect("admin", o.admin ?? o.owner, "setTokenPolicy", A.EXECUTE_TIME_DELAY_REQUEST, true);
  await expect("admin", o.admin ?? o.owner, "payLarge", A.EXECUTE_TIME_DELAY_APPROVE, true);
  await expect("admin", o.admin ?? o.owner, "payLarge", A.SIGN_META_APPROVE, false);

  // ── vault
  const code = await client.getCode({ address: i.vault });
  if (!code || code === "0x") {
    add("vault", "deployed", false, "no code at predicted address");
  } else {
    const read = (functionName: string, args: unknown[] = []) =>
      client.readContract({ address: i.vault, abi: BusinessTreasuryAbi, functionName, args } as any) as Promise<any>;
    const [governance, factory, paused] = await Promise.all([read("governance"), read("factory"), read("paused")]);
    add("vault", "governance = 0xGov", eq(governance, i.gov), governance);
    add("vault", "factory", eq(factory, i.factory), factory);
    add("vault", "not paused", paused === false);
    // Guarded stack: the vault swaps through our adapter, and its pools are TreasuryGuardHook pools.
    if (eq(i.factory, NOTSLACK.BusinessFactory)) {
      const adapter = await read("adapter");
      add("vault", "adapter = guarded UniswapV4Adapter", eq(adapter, NOTSLACK.UniswapV4Adapter), adapter);
      for (const [name, key] of Object.entries(i.pools ?? POOLS) as [string, PoolKey][]) {
        const ok = await read("allowedPool", [poolId(key)]);
        add("vault", `pool ${name} allowed${key.hooks.toLowerCase() === NOTSLACK.TreasuryGuardHook.toLowerCase() ? " (guard hook)" : ""}`, ok === true);
      }
    }
    for (const t of i.tokens ?? (["USDC", "OpenUSD", "ETH"] as TokenSymbol[])) {
      const p = await read("tokenPolicy", [TOKENS[t]]);
      add("vault", `${t} enabled`, p.enabled === true && p.fastCap > 0n, `fastCap ${p.fastCap}, daily ${p.dailyLimit}`);
    }
  }

  const failed = checks.filter((c) => !c.ok);
  return { ok: failed.length === 0, checks, failed };
}

export function formatReport(r: ReadBackReport): string {
  return r.checks.map((c) => `${c.ok ? "✅" : "❌"} [${c.group}] ${c.name}${c.detail ? `  — ${c.detail}` : ""}`).join("\n");
}

