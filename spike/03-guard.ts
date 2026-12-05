// Spike 03: one guard batch — register the vault/factory functions with restricted action sets and
// allowlist targets, INCLUDING the CREATE2-predicted vault that does not exist yet.
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import { parseAbi, type Address } from "viem";
import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS as G,
  GUARD_CONTROLLER_OPERATION_TYPES as OPS,
  GuardConfigActionType,
  GAS_ENVELOPE,
  guardConfigBatchExecutionParams,
  encodeRegisterFunction,
  encodeAddTargetToWhitelist,
  resolveOfficialNetwork,
  getOfficialAddress,
} from "@bloxchain/sdk";
import { chain, publicClient, addr, load, save, sdk, signNew, settle, deployments } from "./lib.ts";
import { SIG, SEL, OP_NAME, ACTIONS } from "./notslack.ts";

const { gov } = load();
const d = deployments();
const network = resolveOfficialNetwork(official as any, chain.id);
const defs = getOfficialAddress(network, "GuardControllerDefinitions" as any) as Address;

const predictedVault = (await publicClient.readContract({
  address: d.BusinessFactory,
  abi: parseAbi(["function predictVault(address) view returns (address)"]),
  functionName: "predictVault",
  args: [gov],
})) as Address;
const vaultCode = await publicClient.getCode({ address: predictedVault });
console.log("predicted vault", predictedVault, "has code:", !!vaultCode && vaultCode !== "0x");

const { guard } = sdk(gov, "BROADCASTER");
const registered = new Set((await guard.getSupportedFunctions()).map((s) => s.toLowerCase()));

const actions = [] as { actionType: GuardConfigActionType; data: `0x${string}` }[];
for (const k of Object.keys(SIG) as (keyof typeof SIG)[]) {
  if (!registered.has(SEL[k].toLowerCase())) {
    actions.push({
      actionType: GuardConfigActionType.REGISTER_FUNCTION,
      data: encodeRegisterFunction(publicClient as any, defs, SIG[k], OP_NAME[k], ACTIONS[k] as any),
    });
  }
}
const targets: [keyof typeof SIG, Address][] = [
  ["createBusiness", d.BusinessFactory],
  ["pay", predictedVault],
  ["payLarge", predictedVault],
  ["agentSwap", predictedVault],
  ["pause", predictedVault],
];
for (const [k, t] of targets) {
  const current = registered.has(SEL[k].toLowerCase()) ? await guard.getFunctionWhitelistTargets(SEL[k]) : [];
  if (!current.map((a) => a.toLowerCase()).includes(t.toLowerCase())) {
    actions.push({
      actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
      data: encodeAddTargetToWhitelist(publicClient as any, defs, SEL[k], t),
    });
  }
}
console.log(`guard batch: ${actions.length} actions`);

if (actions.length) {
  const metaTx = await signNew(
    gov,
    "OWNER",
    {
      requester: addr("OWNER"),
      target: gov,
      value: 0n,
      gasLimit: 8_000_000n, // GAS_ENVELOPE.guardConfigBatch (1M) runs out of gas for 10 actions
      operationType: OPS.CONTROLLER_CONFIG_BATCH,
      executionSelector: G.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
      executionParams: guardConfigBatchExecutionParams(publicClient as any, defs, actions as any),
    },
    G.GUARD_CONFIG_BATCH_META_SELECTOR,
  );
  const res = await guard.guardConfigBatchRequestAndApprove(metaTx, { from: addr("BROADCASTER") });
  const r = await settle("guard batch (owner signs, broadcaster submits)", res.hash);
  save({ guardBatchTx: res.hash, guardBatchGas: r.gasUsed });
}

// Read back
for (const k of Object.keys(SIG) as (keyof typeof SIG)[]) {
  const s: any = await guard.getFunctionSchema(SEL[k]);
  const wl = await guard.getFunctionWhitelistTargets(SEL[k]);
  console.log(
    k.padEnd(15),
    SEL[k],
    `op=${s.operationName}`,
    `actions=0b${Number(s.supportedActionsBitmap).toString(2)}`,
    `revocable=${s.isGrantRevocable}`,
    `protected=${s.isProtected}`,
    `enforce=${s.enforceHandlerRelations}`,
    `handlerFor=[${s.handlerForSelectors}]`,
    `whitelist=[${wl}]`,
  );
}
save({ predictedVault, opTypes: Object.fromEntries(await Promise.all((Object.keys(SIG) as (keyof typeof SIG)[]).map(async (k) => [k, ((await guard.getFunctionSchema(SEL[k])) as any).operationType]))) });
