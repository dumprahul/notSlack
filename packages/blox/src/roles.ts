// The permission matrix (spec §8.1) as data, wired with the recipe proven in the P1 spike:
//   • execution grant on the vault selector, handlerFor = [vault selector], with the step bits the role uses
//   • a "gate" on the GuardController handler the role calls, handlerFor = [handler]
//   • BROADCASTER_ROLE gets the EXECUTE_META bits on every vault selector
//   • OWNER_ROLE already has every handler gate → execution grants only
import { getAddress, type Address, type Hex } from "viem";
import { TxAction as A } from "@bloxchain/sdk";
import { HANDLER, PROTECTED_ROLES, roleHash } from "./constants.ts";
import { PATH, SEL, SETTERS, type GovFn, bitmap } from "./functions.ts";

export interface Org {
  owner: Address;
  /** Relayer first, then backups (Meera). Read back from the account; not configured by the role batch. */
  broadcasters: Address[];
  recovery: Address;
  /**
   * Who requests setter/unpause changes and approves payLarge/setters after 24h.
   * Defaults to the owner, in which case the grants go on OWNER_ROLE (proven path) instead of
   * custom ADMIN_REQUESTER / LARGE_APPROVER roles.
   */
  admin?: Address;
  requesters: Address[];
  fastApprovers: Address[];
  agents: Address[];
  vetoers: Address[];
  guardians: Address[];
}

export interface Grant {
  selector: Hex;
  actions: A[];
  handlerFor: Hex[];
}
export interface RoleSpec {
  name: string;
  hash: Hex;
  /** Protected roles (OWNER, BROADCASTER) exist from mint; we only add grants to them. */
  isProtected: boolean;
  maxWallets: bigint;
  wallets: Address[];
  grants: Grant[];
}

const ADMIN_FNS: GovFn[] = [...SETTERS, "unpause"];
const DELAYED_FNS: GovFn[] = ["payLarge", ...ADMIN_FNS];

const exec = (fn: GovFn, actions: A[]): Grant => ({ selector: SEL[fn], actions, handlerFor: [SEL[fn]] });
const gate = (handler: Hex, actions: A[]): Grant => ({ selector: handler, actions, handlerFor: [handler] });

/** One grant per selector: Bloxchain stores one permission per (role, selector), so merge before encoding. */
function merge(grants: Grant[]): Grant[] {
  const by = new Map<string, Grant>();
  for (const g of grants) {
    const k = g.selector.toLowerCase();
    const cur = by.get(k);
    if (!cur) by.set(k, { ...g, actions: [...g.actions] });
    else for (const a of g.actions) if (!cur.actions.includes(a)) cur.actions.push(a);
  }
  for (const g of by.values()) g.actions.sort((x, y) => x - y);
  return [...by.values()];
}

const uniq = (xs: Address[]) => [...new Set(xs.map((x) => getAddress(x)))];

/** The full role model for one business. Pure: no chain access. */
export function roleModel(org: Org): RoleSpec[] {
  const owner = getAddress(org.owner);
  const admin = getAddress(org.admin ?? org.owner);
  const adminIsOwner = admin === owner;

  // ── OWNER_ROLE: createBusiness one-sig; admin work too when the owner is the admin.
  const ownerGrants: Grant[] = [exec("createBusiness", [A.SIGN_META_REQUEST_AND_APPROVE])];
  if (adminIsOwner) {
    for (const fn of ADMIN_FNS) ownerGrants.push(exec(fn, [A.EXECUTE_TIME_DELAY_REQUEST, A.EXECUTE_TIME_DELAY_CANCEL]));
    for (const fn of DELAYED_FNS) ownerGrants.push(exec(fn, [A.EXECUTE_TIME_DELAY_APPROVE]));
  }

  // ── BROADCASTER_ROLE: the submit half of every signed step.
  const bcastGrants: Grant[] = (Object.keys(PATH) as GovFn[]).map((fn) =>
    exec(
      fn,
      PATH[fn] === "ONE_SIG"
        ? [A.EXECUTE_META_REQUEST_AND_APPROVE]
        : PATH[fn] === "SIGNED"
          ? [A.EXECUTE_META_APPROVE, A.EXECUTE_META_CANCEL]
          : [A.EXECUTE_META_CANCEL],
    ),
  );

  const roles: RoleSpec[] = [
    { name: "OWNER_ROLE", hash: PROTECTED_ROLES.OWNER, isProtected: true, maxWallets: 1n, wallets: [], grants: merge(ownerGrants) },
    { name: "BROADCASTER_ROLE", hash: PROTECTED_ROLES.BROADCASTER, isProtected: true, maxWallets: 0n, wallets: [], grants: merge(bcastGrants) },
  ];
  const custom = (name: string, maxWallets: number, wallets: Address[], grants: Grant[]) =>
    roles.push({ name, hash: roleHash(name), isProtected: false, maxWallets: BigInt(maxWallets), wallets: uniq(wallets), grants: merge(grants) });

  if (!adminIsOwner) {
    custom("ADMIN_REQUESTER", 2, [admin], [
      ...ADMIN_FNS.map((fn) => exec(fn, [A.EXECUTE_TIME_DELAY_REQUEST, A.EXECUTE_TIME_DELAY_CANCEL])),
      gate(HANDLER.executeWithTimeLock, [A.EXECUTE_TIME_DELAY_REQUEST]),
      gate(HANDLER.cancelTimeLock, [A.EXECUTE_TIME_DELAY_CANCEL]),
    ]);
    custom("LARGE_APPROVER", 2, [admin], [
      ...DELAYED_FNS.map((fn) => exec(fn, [A.EXECUTE_TIME_DELAY_APPROVE])),
      gate(HANDLER.approveTimeLock, [A.EXECUTE_TIME_DELAY_APPROVE]),
    ]);
  }
  custom("REQUESTER", 10, org.requesters, [
    ...(["pay", "payLarge", "swap"] as GovFn[]).map((fn) => exec(fn, [A.EXECUTE_TIME_DELAY_REQUEST])),
    gate(HANDLER.executeWithTimeLock, [A.EXECUTE_TIME_DELAY_REQUEST]),
  ]);
  custom("FAST_APPROVER", 5, org.fastApprovers, [
    ...(["pay", "agentPay", "swap"] as GovFn[]).map((fn) => exec(fn, [A.SIGN_META_APPROVE, A.SIGN_META_CANCEL])),
    gate(HANDLER.approveMeta, [A.SIGN_META_APPROVE]),
    gate(HANDLER.cancelMeta, [A.SIGN_META_CANCEL]),
  ]);
  custom("AI_AGENT", 5, org.agents, [
    exec("agentPay", [A.EXECUTE_TIME_DELAY_REQUEST]),
    exec("agentSwap", [A.SIGN_META_REQUEST_AND_APPROVE]),
    exec("agentAutoPay", [A.SIGN_META_REQUEST_AND_APPROVE]),
    gate(HANDLER.executeWithTimeLock, [A.EXECUTE_TIME_DELAY_REQUEST]),
    gate(HANDLER.requestAndApprove, [A.SIGN_META_REQUEST_AND_APPROVE]),
  ]);
  custom("VETOER", 20, org.vetoers, [
    ...DELAYED_FNS.map((fn) => exec(fn, [A.SIGN_META_CANCEL, A.EXECUTE_TIME_DELAY_CANCEL])),
    gate(HANDLER.cancelMeta, [A.SIGN_META_CANCEL]),
    gate(HANDLER.cancelTimeLock, [A.EXECUTE_TIME_DELAY_CANCEL]),
  ]);
  custom("GUARDIAN", 3, org.guardians, [
    exec("pause", [A.SIGN_META_REQUEST_AND_APPROVE]),
    gate(HANDLER.requestAndApprove, [A.SIGN_META_REQUEST_AND_APPROVE]),
  ]);
  return roles;
}

export const grantBitmap = (g: Grant) => bitmap(g.actions);
