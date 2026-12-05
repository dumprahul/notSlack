// Spike 07: can the RECOVERY wallet also be a broadcaster? (spec wants Meera = recovery + backup broadcaster)
// Also decode the two error selectors seen in 06.
import { decodeErrorResult, zeroAddress } from "viem";
import { ALL_ERROR_ABI, txIdFromReceipt } from "@bloxchain/sdk";
import { addr, load, save, sdk, settle, expectFail } from "./lib.ts";

for (const sel of ["0xee142cd7", "0x3b94fe24"] as const) {
  const item = (ALL_ERROR_ABI as any[]).find((e) => e.type === "error" && e.name && sel === (globalThis as any).__x);
  let name = "?";
  try {
    // decode with empty/zero args padding: try a few arg lengths
    for (const pad of ["", "0".repeat(64), "0".repeat(128), "0".repeat(192)]) {
      try {
        name = decodeErrorResult({ abi: ALL_ERROR_ABI as any, data: (sel + pad) as `0x${string}` }).errorName;
        break;
      } catch {}
    }
  } catch {}
  console.log(sel, "=", name, item ? "" : "");
}

const { gov } = load();
const { so } = sdk(gov, "OWNER");
console.log("broadcasters before:", await so.getBroadcasters(), "recovery:", await so.getRecovery());

// Request adding RECOVERY as a broadcaster (currentBroadcaster = 0 → add a slot).
const r = await expectFail("owner requests updateBroadcaster(new = RECOVERY, current = 0)", () =>
  so.updateBroadcasterRequest(addr("RECOVERY"), zeroAddress, { from: addr("OWNER") }),
);
let pendingTxId: bigint | undefined;
if (!r.failed) {
  // The request went on-chain; the rule (if any) would bite at approval. We can't wait 24h in the spike,
  // so record that the REQUEST is accepted and cancel it to leave the account clean.
  const pend = await so.getPendingTransactions();
  pendingTxId = pend[pend.length - 1];
  console.log("pending broadcaster-update txId", pendingTxId);
  const c = await so.updateBroadcasterCancellation(pendingTxId!, { from: addr("OWNER") });
  await settle("owner cancels the broadcaster update", c.hash);
}
save({ recoveryAsBroadcaster: { requestReverted: r.failed, reason: (r as any).reason ?? null, pendingTxId } });
