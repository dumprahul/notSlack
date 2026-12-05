// Spike 07b: request RECOVERY as broadcaster, then approve it immediately with the owner's signature.
import { zeroAddress, toFunctionSelector, type AbiFunction } from "viem";
import { TxAction as A, ABIS } from "@bloxchain/sdk";
import { addr, load, save, sdk, settle, signExisting, expectFail } from "./lib.ts";

const { gov } = load();
const { so } = sdk(gov, "OWNER");
const fn = (ABIS as any).SecureOwnable.find((x: AbiFunction) => x.type === "function" && x.name === "updateBroadcasterApprovalWithMetaTx");
const handler = toFunctionSelector(fn);
console.log("updateBroadcasterApprovalWithMetaTx selector", handler);

const req = await so.updateBroadcasterRequest(addr("RECOVERY"), zeroAddress, { from: addr("OWNER") });
await settle("owner requests RECOVERY as broadcaster", req.hash);
const pend = await so.getPendingTransactions();
const txId = pend[pend.length - 1];

const m = await signExisting(gov, "OWNER", txId, handler, A.SIGN_META_APPROVE);
const r = await expectFail("owner-signed approval (broadcaster submits)", () =>
  sdk(gov, "BROADCASTER").so.updateBroadcasterApprovalWithMetaTx(m, { from: addr("BROADCASTER") }),
);
const broadcasters = await so.getBroadcasters();
console.log("broadcasters after:", broadcasters, "recovery:", await so.getRecovery());
const isBroadcaster = broadcasters.map((b) => b.toLowerCase()).includes(addr("RECOVERY").toLowerCase());
console.log("RECOVERY is now a broadcaster:", isBroadcaster);
save({ recoveryAsBroadcasterApproved: { txId, approveReverted: r.failed, reason: (r as any).reason ?? null, isBroadcaster, broadcasters } });
