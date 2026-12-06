// Relayer core: one job = one intent for one request. Per signer, strictly one at a time.
//   request   → drip gas to the requester, Signer sends executeWithTimeLock from their wallet, we settle → PENDING (txId, releaseAt)
//   approve / cancel / one_sig → Signer returns a signed meta-tx, we broadcast with the BROADCASTER key → APPROVING
//   presigned → a meta-tx the owner already signed with a passkey (time-lock change); the Orchestrator verified it, we broadcast
// Terminal statuses (COMPLETED / FAILED / CANCELLED) are written only by the Indexer, from chain events.
import { formatEther, parseEther, type Address, type Hex } from "viem";
import { GuardController } from "@bloxchain/sdk";
import { Blox, CHAIN, settle, type ReadClient, type Wallet } from "@notslack/blox";
import * as db from "@notslack/db";
import { postSigned } from "@notslack/shared";
import type { MetaTransaction } from "@bloxchain/sdk";
import { KeyedMutex } from "./mutex.ts";

export interface RelayJob {
  requestId: string;
  /** Exactly what the Signer Service accepts (see services/signer/src/intents.ts). */
  intent: { kind: "approve" | "cancel" | "one_sig" | "request" | "presigned"; gov: Address; signer: string; [k: string]: unknown };
}

type SignResult =
  | { kind: "meta"; signer: Address; metaTx: MetaTransaction; sigHash: Hex }
  | { kind: "tx"; signer: Address; hash: Hex };

export interface RelayerDeps {
  sql: db.Sql;
  client: ReadClient;
  broadcaster: Wallet;
  /** Pays gas drips to requester wallets (defaults to the broadcaster). */
  funder?: Wallet;
  signerUrl: string;
  signerSecret: string;
  /** A business's own broadcaster (chosen in setup), or undefined for the shared one. */
  broadcasterFor?: (businessId: string) => Promise<Wallet | undefined>;
  drip?: { min: bigint; amount: bigint };
}

const ACTION: Record<string, string> = {
  approve: "SIGN_META_APPROVE",
  cancel: "SIGN_META_CANCEL",
  one_sig: "SIGN_META_REQUEST_AND_APPROVE",
  presigned: "SIGN_META_REQUEST_AND_APPROVE",
};

export function createRelayer(deps: RelayerDeps) {
  const mutex = new KeyedMutex();
  const drip = deps.drip ?? { min: parseEther("0.0001"), amount: parseEther("0.0003") };
  const funder = deps.funder ?? deps.broadcaster;
  const sign = (intent: RelayJob["intent"]) => postSigned<SignResult>(`${deps.signerUrl}/sign`, deps.signerSecret, intent);

  /** Gas sends go on the business's Transactions tab: the Indexer's chain scan only sees 0xGov / vault txs. */
  async function gasTx(businessId: string, hash: Hex, r: { blockNumber: bigint; status: string; gasUsed: bigint; effectiveGasPrice: bigint }, to: string, value: bigint, label: string) {
    await db.recordChainTx(deps.sql, {
      businessId, hash, block: r.blockNumber, from: funder.account.address, to, value, tag: "gas.fund", label,
      status: r.status === "success" ? "success" : "reverted", gasUsed: r.gasUsed, feeWei: r.gasUsed * r.effectiveGasPrice, source: "relayer",
    });
  }

  async function topUp(businessId: string, signerRef: string) {
    const p = await db.principalBySignerRef(deps.sql, businessId, signerRef);
    if (!p) throw new Error(`no principal for ${signerRef}`);
    const bal = await deps.client.getBalance({ address: p.address as Address });
    if (bal >= drip.min) return;
    const hash = await funder.sendTransaction({ to: p.address as Address, value: drip.amount, chain: CHAIN });
    const r = await deps.client.waitForTransactionReceipt({ hash });
    await gasTx(businessId, hash, r, p.address, drip.amount, `Gas: ${formatEther(drip.amount)} ETH to ${p.name ?? p.address}`);
    await db.audit(deps.sql, { businessId, actor: "relayer", action: "relayer.drip", source: "relayer", payload: { to: p.address, eth: formatEther(drip.amount), hash } });
  }

  /** This business's broadcaster; a dedicated one is topped up from the funder when it runs low. */
  async function broadcasterOf(businessId: string): Promise<Wallet> {
    const own = await deps.broadcasterFor?.(businessId);
    if (!own) return deps.broadcaster;
    const bal = await deps.client.getBalance({ address: own.account.address });
    if (bal < parseEther("0.002") && funder.account.address.toLowerCase() !== own.account.address.toLowerCase()) {
      const hash = await funder.sendTransaction({ to: own.account.address, value: parseEther("0.005"), chain: CHAIN });
      const r = await deps.client.waitForTransactionReceipt({ hash });
      await gasTx(businessId, hash, r, own.account.address, parseEther("0.005"), "Gas: 0.005 ETH top-up for the business's broadcaster");
      await db.audit(deps.sql, { businessId, actor: "relayer", action: "relayer.broadcaster_topup", source: "relayer", payload: { to: own.account.address, hash } });
    }
    return own;
  }

  async function process(job: RelayJob): Promise<{ hash: Hex; txId?: bigint }> {
    const req = await db.requestById(deps.sql, job.requestId);
    if (!req) throw new Error(`unknown request ${job.requestId}`);
    const gov = job.intent.gov;

    return mutex.run(job.intent.signer, async () => {
      if (job.intent.kind === "request") {
        await topUp(req.business_id, job.intent.signer);
        const r = await sign(job.intent);
        if (r.kind !== "tx") throw new Error("signer returned a meta-tx for a request intent");
        await db.setRequestStatus(deps.sql, req.id, "REQUESTED");
        const s = await settle(deps.client, gov, r.hash);
        if (s.txId === undefined) throw new Error(`request ${r.hash} created no Bloxchain record`);
        const rec = await new GuardController(deps.client as any, undefined, gov, CHAIN).getTransaction(s.txId, r.signer);
        await db.setRequestStatus(deps.sql, req.id, "PENDING", { bloxTxId: s.txId, releaseAt: new Date(Number(rec.releaseTime) * 1000) });
        await db.audit(deps.sql, { businessId: req.business_id, actor: r.signer, action: `relayer.request.${req.fn}`, source: "relayer", payload: { hash: r.hash, txId: s.txId } });
        return { hash: r.hash, txId: s.txId };
      }

      const r =
        job.intent.kind === "presigned"
          ? await presigned(job.intent, req.business_id)
          : await sign(job.intent);
      if (r.kind !== "meta") throw new Error("signer returned a tx for a meta intent");
      await db.recordApproval(deps.sql, { requestId: req.id, signer: r.signer, action: ACTION[job.intent.kind], sigHash: r.sigHash });
      const blox = new Blox(deps.client, gov);
      const bc = await broadcasterOf(req.business_id);
      const hash =
        job.intent.kind === "presigned"
          ? await blox.sendTimeLockUpdate(bc, r.metaTx)
          : job.intent.kind === "approve"
          ? await blox.sendApprove(bc, r.metaTx)
          : job.intent.kind === "cancel"
            ? await blox.sendCancel(bc, r.metaTx)
            : await blox.sendOneSig(bc, r.metaTx);
      await db.setApprovalTx(deps.sql, req.id, r.sigHash, hash);
      await db.setRequestStatus(deps.sql, req.id, "APPROVING");
      // Wait for inclusion so the next op for this signer sees the consumed nonce. FAILED is the Indexer's to record.
      const s = await settle(deps.client, gov, hash, { allowFailed: true });
      if ((job.intent.kind === "one_sig" || job.intent.kind === "presigned") && s.txId !== undefined && req.blox_tx_id === null) {
        await db.setRequestStatus(deps.sql, req.id, "APPROVING", { bloxTxId: s.txId });
      }
      await db.audit(deps.sql, {
        businessId: req.business_id,
        actor: "relayer",
        action: `relayer.${job.intent.kind}`,
        source: "relayer",
        payload: { hash, signer: r.signer, sigHash: r.sigHash, gasUsed: s.gasUsed },
      });
      return { hash, txId: s.txId };
    });
  }

  /** An owner-signed meta-tx. Only time-lock updates are accepted this way, and only signed by the account owner. */
  async function presigned(intent: RelayJob["intent"], businessId: string): Promise<SignResult> {
    if (intent.op !== "timeLockUpdate") throw new Error(`unsupported presigned op ${String(intent.op)}`);
    const metaTx = intent.metaTx as MetaTransaction;
    const signer = metaTx.params.signer as Address;
    const business = await db.businessById(deps.sql, businessId);
    if (!business || signer.toLowerCase() !== business.owner_wallet.toLowerCase() || `owner:${signer.toLowerCase()}` !== intent.signer)
      throw new Error("presigned meta-tx is not signed by this business's owner");
    return { kind: "meta", signer, metaTx, sigHash: metaTx.message as Hex };
  }

  /** Called when a job has used up its retries. */
  async function giveUp(job: RelayJob, err: Error) {
    await db.setRequestStatus(deps.sql, job.requestId, "ERROR", { error: err.message.slice(0, 500) });
    await db.audit(deps.sql, { actor: "relayer", action: "relayer.gave_up", source: "relayer", payload: { requestId: job.requestId, error: err.message.slice(0, 500) } });
  }

  return { process, giveUp };
}
export type Relayer = ReturnType<typeof createRelayer>;
