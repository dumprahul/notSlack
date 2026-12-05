// Spike 02: read how the fresh account wires permissions and handler schemas (so our batches copy the real shape).
import { GUARD_CONTROLLER_FUNCTION_SELECTORS as G, RUNTIME_RBAC_FUNCTION_SELECTORS as R } from "@bloxchain/sdk";
import { load, sdk, roleHash, save } from "./lib.ts";

const { gov } = load();
const { rbac } = sdk(gov, "OWNER");
const bits = (b: number) => [...Array(9).keys()].filter((i) => (b >> i) & 1).join(",");

console.log("GuardController selectors:", G);
console.log("RuntimeRBAC selectors:", R);

const names: Record<string, string> = {};
for (const sel of await rbac.getSupportedFunctions()) {
  const s: any = await rbac.getFunctionSchema(sel);
  names[sel] = s.functionSignature;
}

console.log("\n== handler schemas ==");
for (const [k, sel] of Object.entries(G)) {
  const s: any = await rbac.getFunctionSchema(sel as `0x${string}`).catch(() => null);
  if (!s) continue;
  console.log(
    k.padEnd(42),
    sel,
    `actions[${bits(Number(s.supportedActionsBitmap))}]`,
    `enforce=${s.enforceHandlerRelations}`,
    `revocable=${s.isGrantRevocable}`,
    `protected=${s.isProtected}`,
    `handlerFor=[${s.handlerForSelectors}]`,
  );
}

console.log("\n== OWNER_ROLE permissions ==");
const perms: any[] = await rbac.getActiveRolePermissions(roleHash("OWNER_ROLE"));
for (const p of perms) {
  console.log(
    (names[p.functionSelector] ?? p.functionSelector).slice(0, 70).padEnd(72),
    `granted[${bits(Number(p.grantedActionsBitmap))}]`,
    `handlerFor=[${p.handlerForSelectors}]`,
  );
}
console.log("\n== BROADCASTER_ROLE permissions ==");
for (const p of (await rbac.getActiveRolePermissions(roleHash("BROADCASTER_ROLE"))) as any[]) {
  console.log((names[p.functionSelector] ?? p.functionSelector).slice(0, 70).padEnd(72), `granted[${bits(Number(p.grantedActionsBitmap))}]`, `handlerFor=[${p.handlerForSelectors}]`);
}
save({ ownerPermissionCount: perms.length });
