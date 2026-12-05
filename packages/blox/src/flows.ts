// Meta-tx builders and submitters (spec §12.5–12.8).
//
// Signing is split in three so a remote signer (Privy server wallet, passkey) never needs this process to
// hold a key:   prepare*  → { unsigned, digest, typedData }   (contract computes the EIP-712 digest)
//               signer    → signature over the RAW digest     (never personal_sign)
//               finalize  → verified, signed MetaTransaction   (recovered address must equal the signer)
//
// Nonces are per signer and sequential and are baked in at prepare time: prepare → sign → submit one op per
// signer at a time (the P5 relayer queues per signer).
import { encodeAbiParameters, type Account, type Address, type Chain, type Hex, type Transport, type WalletClient } from "viem";
import type { ReadClient } from "./constants.ts";
import { privateKeyToAccount } from "viem/accounts";
import {
  GuardController,
  RuntimeRBAC,
  SecureOwnable,
  OPERATION_TYPES,
  SECURITY_FUNCTION_SELECTORS,
  MetaTransactionSigner,
  TxAction as A,
  type MetaTransaction,
  type TxParams,
} from "@bloxchain/sdk";
import { CHAIN, HANDLER, TTL, checkTimeLock } from "./constants.ts";
import { OP_TYPE, SEL, type GovFn, type VaultFn } from "./functions.ts";
import { EXEC_GAS, createBusinessParams, vaultParams, type InitConfig, type VaultArgs } from "./vault.ts";
import { settle, type Settled } from "./outcome.ts";
import type { ConfigBatch } from "./config.ts";

export type Wallet = WalletClient<Transport, Chain, Account>;

/**
 * Outer gas for any tx that EXECUTES a guarded call. Never let eth_estimateGas pick it: the inner call running
 * out of gas does not revert the outer tx, so the estimate converges on a limit where the outer succeeds and the
 * inner record is FAILED with empty data (seen live on the first P4 run: 19-action guard batch).
 */
export const OUTER_GAS = { overhead: 1_500_000n, cap: 16_000_000n };
export const outerGas = (innerGasLimit: bigint) => {
  const g = innerGasLimit + innerGasLimit / 10n + OUTER_GAS.overhead;
  return g > OUTER_GAS.cap ? OUTER_GAS.cap : g;
};
const innerGasOf = (m: MetaTransaction) => BigInt(m.txRecord.params.gasLimit);

/** Anything that can sign a raw 32-byte digest: a local key now, a Privy server wallet in P5. */
export interface DigestSigner {
  address: Address;
  signDigest(digest: Hex): Promise<Hex>;
}
export function localSigner(privateKey: Hex): DigestSigner {
  const acc = privateKeyToAccount(privateKey);
  return { address: acc.address, signDigest: (hash) => acc.sign({ hash }) };
}

export interface Prepared {
  unsigned: MetaTransaction;
  /** EIP-712 digest computed by the account itself; what the signer signs. */
  digest: Hex;
  /** Full typed-data payload, for signers that want to show/verify fields (eth_signTypedData_v4). */
  typedData: unknown;
  signer: Address;
}

export interface GuardedCall {
  target: Address;
  selector: Hex;
  params: Hex;
  operationType: Hex;
  gasLimit: bigint;
  value?: bigint;
}
/** A call into the vault, by function name. */
export function vaultCall<F extends VaultFn>(vault: Address, fn: F, args: VaultArgs<F>, gasLimit = EXEC_GAS[fn]): GuardedCall {
  return { target: vault, selector: SEL[fn], params: vaultParams(fn, args), operationType: OP_TYPE[fn], gasLimit };
}
/**
 * Change the account's time lock (Bloxchain TIMELOCK_UPDATE). One owner signature, a broadcaster submits
 * (`Blox.sendTimeLockUpdate`); applies at once, to requests made after it. Prepare with
 * `blox.prepareNew(owner, call, TIME_LOCK_UPDATE_HANDLER)`.
 */
export function timeLockUpdateCall(gov: Address, newSec: bigint): GuardedCall {
  return {
    target: gov,
    selector: SECURITY_FUNCTION_SELECTORS.UPDATE_TIMELOCK_SELECTOR as Hex,
    params: encodeAbiParameters([{ type: "uint256" }], [checkTimeLock(newSec)]),
    operationType: OPERATION_TYPES.TIMELOCK_UPDATE as Hex,
    gasLimit: 200_000n,
  };
}
export const TIME_LOCK_UPDATE_HANDLER = SECURITY_FUNCTION_SELECTORS.UPDATE_TIMELOCK_META_SELECTOR as Hex;
/** factory.createBusiness(id, cfg) through 0xGov (spec §12.5). msg.sender at the factory = 0xGov. */
export function createBusinessCall(factory: Address, id: Hex, cfg: InitConfig, gasLimit = EXEC_GAS.createBusiness): GuardedCall {
  return { target: factory, selector: SEL.createBusiness, params: createBusinessParams(id, cfg), operationType: OP_TYPE.createBusiness, gasLimit };
}

export class Blox {
  private readonly reader: GuardController;
  private readonly metaSigner: MetaTransactionSigner;
  constructor(
    readonly client: ReadClient,
    readonly gov: Address,
    readonly chain: Chain = CHAIN,
  ) {
    this.reader = new GuardController(client as any, undefined, gov, chain);
    this.metaSigner = new MetaTransactionSigner(client as any, undefined, gov, chain);
  }

  // ------------------------------------------------------------ prepare / sign / finalize
  private async metaParams(handler: Hex, action: A, signer: Address, ttl: bigint) {
    return this.reader.createMetaTxParams(this.gov, handler, action, ttl, 0n, signer);
  }
  private async wrap(unsigned: MetaTransaction, signer: Address): Promise<Prepared> {
    return { unsigned, digest: unsigned.message as Hex, typedData: await this.metaSigner.buildTypedData(unsigned), signer };
  }
  /** New record, approved in the same signature (one-sig ops, config batches, createBusiness). */
  async prepareNew(signer: Address, call: GuardedCall, handler: Hex = HANDLER.requestAndApprove, ttl: bigint = TTL.human): Promise<Prepared> {
    const tx: TxParams = {
      requester: signer,
      target: call.target,
      value: call.value ?? 0n,
      gasLimit: call.gasLimit,
      operationType: call.operationType,
      executionSelector: call.selector,
      executionParams: call.params,
    };
    const mp = await this.metaParams(handler, A.SIGN_META_REQUEST_AND_APPROVE, signer, ttl);
    return this.wrap(await this.metaSigner.createUnsignedMetaTransactionForNew(tx, mp), signer);
  }
  /** Approval or cancel (veto) of an existing pending record. */
  async prepareExisting(signer: Address, txId: bigint, kind: "approve" | "cancel", ttl: bigint = TTL.human): Promise<Prepared> {
    const [handler, action] = kind === "approve" ? [HANDLER.approveMeta, A.SIGN_META_APPROVE] : [HANDLER.cancelMeta, A.SIGN_META_CANCEL];
    const mp = await this.metaParams(handler, action, signer, ttl);
    return this.wrap(await this.metaSigner.createUnsignedMetaTransactionForExisting(txId, mp), signer);
  }
  /** Attach an externally produced signature; throws unless it recovers to the expected signer. */
  finalize(p: Prepared, signature: Hex): Promise<MetaTransaction> {
    return this.metaSigner.createSignedMetaTransactionWithSignature(p.unsigned, signature);
  }
  async sign(p: Prepared, signer: DigestSigner): Promise<MetaTransaction> {
    if (signer.address.toLowerCase() !== p.signer.toLowerCase()) throw new Error(`prepared for ${p.signer}, not ${signer.address}`);
    return this.finalize(p, await signer.signDigest(p.digest));
  }

  // ------------------------------------------------------------ convenience: prepare + sign in one go
  async signOneSig(signer: DigestSigner, call: GuardedCall, ttl: bigint = TTL.human) {
    return this.sign(await this.prepareNew(signer.address, call, HANDLER.requestAndApprove, ttl), signer);
  }
  async signApprove(signer: DigestSigner, txId: bigint, ttl: bigint = TTL.human) {
    return this.sign(await this.prepareExisting(signer.address, txId, "approve", ttl), signer);
  }
  async signCancel(signer: DigestSigner, txId: bigint, ttl: bigint = TTL.human) {
    return this.sign(await this.prepareExisting(signer.address, txId, "cancel", ttl), signer);
  }
  /** Guard or role config batch, signed by the owner (onboarding steps 4 and 7). */
  prepareBatch(owner: Address, b: ConfigBatch, ttl: bigint = TTL.human) {
    return this.prepareNew(
      owner,
      { target: this.gov, selector: b.executionSelector, params: b.executionParams, operationType: b.operationType, gasLimit: b.gasLimit },
      b.metaSelector,
      ttl,
    );
  }

  // ------------------------------------------------------------ submit (broadcaster) — always settles
  private guard(w: Wallet) {
    return new GuardController(this.client as any, w as any, this.gov, this.chain);
  }
  private done(hash: Hex, opts?: { allowFailed?: boolean }): Promise<Settled> {
    return settle(this.client, this.gov, hash, opts);
  }
  /** Broadcast without waiting; pair with `settle()` (the Relayer records the hash first, the Indexer matches on it). */
  async sendOneSig(broadcaster: Wallet, m: MetaTransaction): Promise<Hex> {
    return (await this.guard(broadcaster).requestAndApproveExecution(m, { from: broadcaster.account.address, gas: outerGas(innerGasOf(m)) })).hash;
  }
  async sendApprove(broadcaster: Wallet, m: MetaTransaction): Promise<Hex> {
    return (await this.guard(broadcaster).approveTimeLockExecutionWithMetaTx(m, { from: broadcaster.account.address, gas: outerGas(innerGasOf(m)) })).hash;
  }
  async sendTimeLockUpdate(broadcaster: Wallet, m: MetaTransaction): Promise<Hex> {
    const so = new SecureOwnable(this.client as any, broadcaster as any, this.gov, this.chain);
    return (await so.updateTimeLockRequestAndApprove(m, { from: broadcaster.account.address, gas: outerGas(innerGasOf(m)) })).hash;
  }
  async sendCancel(broadcaster: Wallet, m: MetaTransaction): Promise<Hex> {
    return (await this.guard(broadcaster).cancelTimeLockExecutionWithMetaTx(m, { from: broadcaster.account.address })).hash;
  }
  async submitOneSig(broadcaster: Wallet, m: MetaTransaction, opts?: { allowFailed?: boolean }) {
    return this.done(await this.sendOneSig(broadcaster, m), opts);
  }
  async submitApprove(broadcaster: Wallet, m: MetaTransaction, opts?: { allowFailed?: boolean }) {
    return this.done(await this.sendApprove(broadcaster, m), opts);
  }
  async submitCancel(broadcaster: Wallet, m: MetaTransaction) {
    return this.done(await this.sendCancel(broadcaster, m));
  }
  async submitBatch(broadcaster: Wallet, kind: ConfigBatch["kind"], m: MetaTransaction) {
    const from = { from: broadcaster.account.address, gas: outerGas(innerGasOf(m)) };
    const res =
      kind === "guard"
        ? await this.guard(broadcaster).guardConfigBatchRequestAndApprove(m, from)
        : await new RuntimeRBAC(this.client as any, broadcaster as any, this.gov, this.chain).roleConfigBatchRequestAndApprove(m, from);
    return this.done(res.hash);
  }

  // ------------------------------------------------------------ on-chain steps (the wallet pays gas)
  /** On-chain request (REQUESTER / AI_AGENT for SIGNED fns; requester or admin for DELAY_ONLY). Returns the pending txId. */
  async request(requester: Wallet, call: GuardedCall): Promise<Settled & { txId: bigint }> {
    const s = await this.done(await this.sendRequest(requester, call));
    if (s.txId === undefined) throw new Error(`request ${s.hash} produced no txId`);
    return s as Settled & { txId: bigint };
  }
  /** Same as `request` but returns the tx hash without waiting (the Relayer settles it). */
  async sendRequest(requester: Wallet, call: GuardedCall): Promise<Hex> {
    const res = await this.guard(requester).executeWithTimeLock(
      call.target,
      call.value ?? 0n,
      call.selector,
      call.params,
      call.gasLimit,
      call.operationType,
      { from: requester.account.address },
    );
    return res.hash;
  }
  /** On-chain approve after the time lock (LARGE_APPROVER / owner). Fails with BeforeReleaseTime if early. */
  async approveAfterDelay(approver: Wallet, txId: bigint, opts?: { allowFailed?: boolean }) {
    const rec = await this.reader.getTransaction(txId, approver.account.address);
    const gas = outerGas(BigInt(rec.params.gasLimit));
    return this.done((await this.guard(approver).approveTimeLockExecution(txId, { from: approver.account.address, gas })).hash, opts);
  }
  async cancelOnChain(wallet: Wallet, txId: bigint) {
    return this.done((await this.guard(wallet).cancelTimeLockExecution(txId, { from: wallet.account.address })).hash);
  }
}

/** Which GovFn a selector belongs to (for logs / the Indexer). */
export const fnOfSelector = (sel: Hex): GovFn | undefined =>
  (Object.keys(SEL) as GovFn[]).find((f) => SEL[f].toLowerCase() === sel.toLowerCase());
