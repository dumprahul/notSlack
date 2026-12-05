// Spike 08: the one path that needs real time — payLarge approved on-chain AFTER the 24h lock.
// Run once to queue the request; run again ≥24h later to release it.
// Note: the vault was paused in 06-G, so the release is expected to execute and record FAILED(IsPaused) —
// that still proves the delayed-approve path end to end (and shows pause beats a matured payLarge).
import { encodeAbiParameters, parseAbiParameters, keccak256, toHex } from "viem";
import { txIdFromReceipt } from "@bloxchain/sdk";
import { publicClient, addr, load, save, sdk, settle, deployments } from "./lib.ts";
import { SEL } from "./notslack.ts";

const st = load();
const { gov, vault, opTypes } = st;
const d = deployments();
const { guard } = sdk(gov, "OWNER");
const now = (await publicClient.getBlock()).timestamp;

if (!st.payLargeQueued) {
  const params = encodeAbiParameters(parseAbiParameters("bytes32,address,address,uint256,bytes32,uint64"), [
    keccak256(toHex(`payLarge-release-${Date.now()}`)), d.USDC, addr("SUPPLIER"), 6_000_000n, keccak256(toHex("INV-LARGE")), now + 72n * 3600n,
  ]);
  const res = await guard.executeWithTimeLock(vault, 0n, SEL.payLarge, params, 500_000n, opTypes.payLarge, { from: addr("OWNER") });
  const r = await settle("owner queues payLarge 6 USDC", res.hash);
  const txId = txIdFromReceipt(r)!;
  const rec: any = await guard.getTransaction(txId);
  save({ payLargeQueued: { txId, releaseTime: rec.releaseTime, requestTx: res.hash } });
  console.log(`queued txId ${txId}; releasable at ${new Date(Number(rec.releaseTime) * 1000).toISOString()}`);
} else {
  const { txId, releaseTime } = st.payLargeQueued;
  if (now < BigInt(releaseTime)) {
    console.log(`not yet: ${Number(BigInt(releaseTime) - now) / 3600}h left`);
  } else {
    const res = await guard.approveTimeLockExecution(BigInt(txId), { from: addr("OWNER") });
    await settle("owner approves payLarge after 24h", res.hash);
    save({ payLargeReleased: res.hash });
  }
}
