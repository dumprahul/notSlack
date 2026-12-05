// Spike 04: role batches.
//   R1 — grants on the PROTECTED roles (OWNER, BROADCASTER) for our vault functions.
//   R2 — custom roles REQUESTER / FAST_APPROVER / VETOER / AI_AGENT / GUARDIAN, each with
//        (a) a grant on the vault selector and (b) a "gate" on the GuardController handler it calls.
//        GUARDIAN gets the RECOVERY wallet (can recovery hold a custom role?).
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import { type Address, type Hex } from "viem";
import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS as G,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RR,
  RUNTIME_RBAC_OPERATION_TYPES as ROPS,
  RoleConfigActionType as RA,
  TxAction as A,
  roleConfigBatchExecutionParams,
  encodeCreateRole,
  encodeAddWallet,
  encodeAddFunctionToRole,
  resolveOfficialNetwork,
  getOfficialAddress,
} from "@bloxchain/sdk";
import { chain, publicClient, addr, load, save, sdk, signNew, settle, roleHash, type Who } from "./lib.ts";
import { SEL, bitmap } from "./notslack.ts";

const { gov } = load();
const network = resolveOfficialNetwork(official as any, chain.id);
const defs = getOfficialAddress(network, "RuntimeRBACDefinitions" as any) as Address;
const { rbac } = sdk(gov, "BROADCASTER");

type Action = { actionType: RA; data: Hex };
const grant = (role: Hex, selector: Hex, actions: number[], handlerFor: Hex[] = [selector]): Action => ({
  actionType: RA.ADD_FUNCTION_TO_ROLE,
  data: encodeAddFunctionToRole(publicClient as any, defs, role, {
    functionSelector: selector,
    grantedActionsBitmap: bitmap(actions),
    handlerForSelectors: handlerFor,
  }),
});

async function submit(label: string, actions: Action[]) {
  const metaTx = await signNew(
    gov,
    "OWNER",
    {
      requester: addr("OWNER"),
      target: gov,
      value: 0n,
      gasLimit: 12_000_000n,
      operationType: ROPS.ROLE_CONFIG_BATCH,
      executionSelector: RR.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
      executionParams: roleConfigBatchExecutionParams(publicClient as any, defs, actions as any),
    },
    RR.ROLE_CONFIG_BATCH_META_SELECTOR,
  );
  const res = await rbac.roleConfigBatchRequestAndApprove(metaTx, { from: addr("BROADCASTER") });
  return settle(label, res.hash);
}

const st = load();
// ---------------------------------------------------------------- R1: protected roles
if (!st.r1Tx) {
  const OWNER = roleHash("OWNER_ROLE");
  const BCAST = roleHash("BROADCASTER_ROLE");
  const r1: Action[] = [
    grant(OWNER, SEL.createBusiness, [A.SIGN_META_REQUEST_AND_APPROVE]),
    grant(OWNER, SEL.payLarge, [A.EXECUTE_TIME_DELAY_REQUEST, A.EXECUTE_TIME_DELAY_APPROVE, A.EXECUTE_TIME_DELAY_CANCEL]),
    grant(BCAST, SEL.createBusiness, [A.EXECUTE_META_REQUEST_AND_APPROVE]),
    grant(BCAST, SEL.agentSwap, [A.EXECUTE_META_REQUEST_AND_APPROVE]),
    grant(BCAST, SEL.pause, [A.EXECUTE_META_REQUEST_AND_APPROVE]),
    grant(BCAST, SEL.pay, [A.EXECUTE_META_APPROVE, A.EXECUTE_META_CANCEL]),
    grant(BCAST, SEL.payLarge, [A.EXECUTE_META_CANCEL]),
  ];
  const r = await submit(`R1 protected-role grants (${r1.length} actions)`, r1);
  save({ r1Tx: r.transactionHash, r1Gas: r.gasUsed });
}

// ---------------------------------------------------------------- R2: custom roles
const custom: { name: string; wallets: Who[]; grants: [Hex, number[]][]; gate: [Hex, number[]] }[] = [
  { name: "REQUESTER", wallets: ["REQUESTER"], grants: [[SEL.pay, [A.EXECUTE_TIME_DELAY_REQUEST]]], gate: [G.EXECUTE_WITH_TIMELOCK_SELECTOR, [A.EXECUTE_TIME_DELAY_REQUEST]] },
  { name: "FAST_APPROVER", wallets: ["APPROVER"], grants: [[SEL.pay, [A.SIGN_META_APPROVE]]], gate: [G.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, [A.SIGN_META_APPROVE]] },
  { name: "VETOER", wallets: ["VETOER"], grants: [[SEL.pay, [A.SIGN_META_CANCEL]], [SEL.payLarge, [A.SIGN_META_CANCEL]]], gate: [G.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR, [A.SIGN_META_CANCEL]] },
  { name: "AI_AGENT", wallets: ["AGENT"], grants: [[SEL.agentSwap, [A.SIGN_META_REQUEST_AND_APPROVE]]], gate: [G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, [A.SIGN_META_REQUEST_AND_APPROVE]] },
  { name: "GUARDIAN", wallets: ["RECOVERY"], grants: [[SEL.pause, [A.SIGN_META_REQUEST_AND_APPROVE]]], gate: [G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, [A.SIGN_META_REQUEST_AND_APPROVE]] },
];
const existing = new Set((await rbac.getSupportedRoles()).map((h) => h.toLowerCase()));
const r2: Action[] = [];
for (const role of custom) {
  const h = roleHash(role.name);
  if (existing.has(h.toLowerCase())) continue;
  r2.push({ actionType: RA.CREATE_ROLE, data: encodeCreateRole(publicClient as any, defs, role.name, 5n) });
  for (const [sel, acts] of role.grants) r2.push(grant(h, sel, acts));
  r2.push(grant(h, role.gate[0], role.gate[1])); // gate: handler selector, handlerFor = itself
  for (const w of role.wallets) r2.push({ actionType: RA.ADD_WALLET, data: encodeAddWallet(publicClient as any, defs, h, addr(w)) });
}
if (r2.length) {
  const r = await submit(`R2 custom roles (${r2.length} actions)`, r2);
  save({ r2Tx: r.transactionHash, r2Gas: r.gasUsed });
}

// ---------------------------------------------------------------- read back
for (const name of ["OWNER_ROLE", "BROADCASTER_ROLE", ...custom.map((c) => c.name)]) {
  const h = roleHash(name);
  const perms: any[] = await rbac.getActiveRolePermissions(h).catch(() => []);
  const ours = perms.filter((p) => Object.values(SEL).includes(p.functionSelector) || Object.values(G).includes(p.functionSelector));
  const wallets = await rbac.getAuthorizedWallets(h).catch(() => []);
  console.log(
    name.padEnd(16),
    `wallets=${wallets.length}`,
    ours.map((p) => `${p.functionSelector}:0b${Number(p.grantedActionsBitmap).toString(2)}`).join(" "),
  );
}
console.log("RECOVERY wallet roles:", await rbac.getWalletRoles(addr("RECOVERY")));
