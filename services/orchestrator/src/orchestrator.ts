// Orchestrator (spec §5.2, §10). Turns a request from Slack, an agent (MCP/API) or the owner portal into
// exactly one vault call, checks it, records it, and hands a typed intent to the Relayer.
//
//   resolve actor → business + principal (active, right role)
//   parse token/amount, supplier by name
//   pick the vault function (pay / payLarge / agentPay / agentAutoPay / swap / agentSwap / pause)
//   pre-flight the exact call as 0xGov: a vault revert is refused here with the vault's own reason
//   create the request row + audit, enqueue the intent
//
// Owner actions (config setters, unpause, release after the time lock, owner cancel, time-lock change) are passkey-signed in the portal:
// the Orchestrator returns unsigned calldata and tracks the hash the portal reports.
import { randomUUID } from "node:crypto";
import { keccak256, toBytes, type Address, type Hex } from "viem";
import { GuardController } from "@bloxchain/sdk";
import {
  Blox,
  BloxReader,
  CHAIN,
  TIME_LOCK_UPDATE_HANDLER,
  checkTimeLock,
  timeLockUpdateCall,
  TOKENS,
  formatTimeLock,
  guardReader,
  isGuardedPool,
  POOLS,
  requestId as toRequestId,
  settle,
  unsignedCancel,
  unsignedRelease,
  unsignedRequest,
  vaultCall,
  type ReadClient,
  type TokenSymbol,
  type UnsignedTx,
  type VaultArgs,
  type VaultFn,
} from "@notslack/blox";
import * as db from "@notslack/db";
import { fromWire, toWire } from "@notslack/shared";
import type { RelayJob } from "@notslack/relayer";
import { fromUnits, symbolOf, toUnits, tokenSymbol } from "./amounts.ts";
import { Rejected } from "./errors.ts";
import { APPROVABLE, VETOABLE, deadlineSec, pickPayFn, poolCandidates, type ActorKind } from "./policy.ts";
import { KIND, preflight, vaultReader } from "./vault.ts";

export type Actor =
  | { kind: "slack"; teamId: string; userId: string }
  | { kind: "agent"; apiKey: string }
  /** The portal, after it verified the owner's passkey session for this business. */
  | { kind: "owner"; businessId: string }
  /**
   * The portal, after it verified a Privy access token. The owner of the business (by Privy user id) or a member
   * (by Privy user id, or by the email the owner invited them with). The portal's server checked the token.
   */
  | { kind: "privy"; businessId: string; userId: string; email?: string };

export interface OrchestratorDeps {
  sql: db.Sql;
  client: ReadClient;
  enqueue: (job: RelayJob) => Promise<unknown>;
}

export interface Accepted {
  request: db.RequestRow;
  fn: string;
  /** What happens next, in words (Slack card / MCP result). */
  next: string;
}

const OWNER_FNS = ["setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setSwapParams", "unpause"] as const;
export type OwnerFn = (typeof OWNER_FNS)[number];

/** Attempts worth showing in the activity feed when refused. */
const REFUSAL_LOGGED = new Set(["requestPayment", "autoPay", "swap", "approve", "reject", "veto", "pause"]);

export function createOrchestrator(deps: OrchestratorDeps) {
  const { sql, client } = deps;

  // ------------------------------------------------------------ who is asking
  async function resolve(actor: Actor) {
    let business: db.Business | undefined;
    let principal: db.Principal | undefined;
    if (actor.kind === "slack") {
      business = await db.businessBySlack(sql, actor.teamId);
      if (business) principal = await db.principalBySlack(sql, business.id, actor.userId);
    } else if (actor.kind === "agent") {
      principal = await db.agentByApiKey(sql, actor.apiKey);
      if (principal) business = await db.businessById(sql, principal.business_id);
    } else if (actor.kind === "privy") {
      business = await db.businessById(sql, actor.businessId);
      if (business) {
        principal = await db.principalByPrivy(sql, business.id, actor.userId, actor.email);
        if (principal) await db.linkMemberPrivy(sql, principal.id, actor.userId);
      }
    } else {
      business = await db.businessById(sql, actor.businessId);
    }
    const isOwner =
      actor.kind === "owner" ||
      (actor.kind === "privy" && !!business && business.owner_privy_user_id === actor.userId) ||
      // the owner linked their Slack account by email (see /slack/link)
      (actor.kind === "slack" && !!business && !!business.owner_slack_user_id && business.owner_slack_user_id === actor.userId);
    if (!business?.gov_account || !business.vault) throw new Rejected("NoBusiness", "this workspace has no treasury yet");
    if (!isOwner && (!principal || principal.status !== "active")) throw new Rejected("NotAMember", "you are not set up on this treasury");
    return { business, principal, isOwner, gov: business.gov_account as Address, vault: business.vault as Address };
  }
  type Ctx = Awaited<ReturnType<typeof resolve>>;

  function needRole(ctx: Ctx, role: string): db.Principal {
    const p = ctx.principal;
    if (!p || !p.roles.includes(role)) throw new Rejected("MissingRole", `needs the ${role} role`);
    return p;
  }
  const kindOf = (p: db.Principal): ActorKind => p.kind;

  // ------------------------------------------------------------ shared bits
  const chainNow = async () => (await client.getBlock()).timestamp;
  /** The account's time lock, from chain (views are permissioned: read as the owner). It can change, so never cached. */
  const timeLockOf = (ctx: Ctx) => new BloxReader(client, ctx.gov, ctx.business.owner_wallet as Address).timeLockSec();
  const deadlineOf = async (ctx: Ctx, fn: string) => (await chainNow()) + deadlineSec(fn, fn === "payLarge" ? await timeLockOf(ctx) : 0n);
  const invoiceRef = (ref: string): Hex => keccak256(toBytes(ref));

  /** Same idempotency key → same request (a double-clicked button or retried MCP call makes one payment). */
  async function newKey(ctx: Ctx, idempotencyKey?: string) {
    const key = toRequestId(`${ctx.business.id}:${idempotencyKey ?? randomUUID()}`);
    const existing = idempotencyKey ? await db.requestByKey(sql, ctx.business.id, key) : undefined;
    return { key, existing };
  }

  /** Spec §6.4 / §13.3: agents name a supplier; they never type an address. Staff may paste one (the vault still requires a supplier). */
  async function supplierAddress(ctx: Ctx, to: string): Promise<{ address: Address; name: string; autoPay: boolean }> {
    if (/^0x[0-9a-fA-F]{40}$/.test(to)) {
      if (ctx.principal?.kind === "agent") throw new Rejected("AddressNotAllowed", "agents pick a supplier by name, never an address");
      const s = await db.supplierByAddress(sql, ctx.business.id, to);
      return { address: to.toLowerCase() as Address, name: s?.name ?? to, autoPay: s?.auto_pay ?? false };
    }
    const s = await db.supplierByName(sql, ctx.business.id, to);
    if (!s) throw new Rejected("UnknownSupplier", `no supplier called "${to}"`);
    return { address: s.address as Address, name: s.name, autoPay: s.auto_pay };
  }

  async function record(ctx: Ctx, p: db.Principal | { name: string; address: string }, r: Parameters<typeof db.createRequest>[1], extra: { tokenOut?: string; reason?: string; details?: Record<string, unknown> }) {
    const req = await db.createRequest(sql, r);
    if (extra.tokenOut || extra.reason || extra.details) await db.setRequestDetails(sql, req.id, extra);
    await db.audit(sql, { businessId: ctx.business.id, actor: p.name, action: `${r.fn}.requested`, source: "orchestrator", payload: { requestId: req.id, ...r, ...extra } });
    return (await db.requestById(sql, req.id))!;
  }

  const wirePay = (key: Hex, token: TokenSymbol, to: Address, amount: bigint, ref: Hex, deadline: bigint) => ({
    requestKey: key,
    token: TOKENS[token].toLowerCase(),
    to: to.toLowerCase(),
    amount,
    ref,
    deadline,
  });

  // ------------------------------------------------------------ payments
  /** "Pay Acme 400 USDC for INV-2231". Staff → pay / payLarge by fastCap; agent → agentPay (a human approves). */
  async function requestPayment(actor: Actor, i: { to: string; token: string; amount: string; ref?: string; reason?: string; idempotencyKey?: string }): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = ctx.principal;
    if (!p) throw new Rejected("MissingRole", "the owner approves and releases payments but does not request them: a team member with the REQUESTER role makes the request");
    const kind = kindOf(p);
    needRole(ctx, kind === "agent" ? "AI_AGENT" : "REQUESTER");
    const { key, existing } = await newKey(ctx, i.idempotencyKey);
    if (existing) return { request: existing, fn: existing.fn, next: "already requested" };

    const token = tokenSymbol(i.token);
    const amount = toUnits(token, i.amount);
    const to = await supplierAddress(ctx, i.to);
    const reader = vaultReader(client, ctx.vault);
    const policy = await reader.policy(token);
    const fn = pickPayFn(kind, amount, policy.fastCap);
    const ref = i.ref?.trim() || `REQ-${key.slice(2, 10)}`;
    const deadline = await deadlineOf(ctx, fn);
    const args = wirePay(key, token, to.address, amount, invoiceRef(ref), deadline);
    await preflight(client, ctx.gov, ctx.vault, fn, [key, TOKENS[token], to.address, amount, args.ref, deadline] as VaultArgs<typeof fn>);

    const request = await record(ctx, p, { businessId: ctx.business.id, requestKey: key, fn, requester: p.address, token, amount, supplier: to.address, ref, deadline: new Date(Number(deadline) * 1000) }, { reason: i.reason, details: { supplierName: to.name, by: p.kind } });
    await deps.enqueue({ requestId: request.id, intent: { kind: "request", gov: ctx.gov, signer: p.signer_ref, fn, args } });
    const human = `${fromUnits(token, amount)} ${token} to ${to.name}`;
    const next =
      fn === "payLarge"
        ? `${human} is above the fast cap: it goes on-chain with a veto window of ${formatTimeLock(await timeLockOf(ctx))}, then the owner releases it`
        : `${human} needs one approver`;
    return { request, fn, next };
  }

  /** Agent auto-pay (one signature, no human): small, approved supplier, once per invoice, monthly cap. */
  async function autoPay(actor: Actor, i: { to: string; token: string; amount: string; invoice: string; idempotencyKey?: string }): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = needRole(ctx, "AI_AGENT");
    if (p.kind !== "agent") throw new Rejected("MissingRole", "auto-pay is for agents");
    const { key, existing } = await newKey(ctx, i.idempotencyKey ?? `auto:${i.invoice}`);
    if (existing) return { request: existing, fn: existing.fn, next: "already requested" };

    const token = tokenSymbol(i.token);
    const amount = toUnits(token, i.amount);
    const to = await supplierAddress(ctx, i.to);
    if (!to.autoPay) throw new Rejected("NotAutoPaySupplier", `${to.name} is not auto-pay eligible`);
    const deadline = await deadlineOf(ctx, "agentAutoPay");
    const args = wirePay(key, token, to.address, amount, invoiceRef(i.invoice), deadline);
    await preflight(client, ctx.gov, ctx.vault, "agentAutoPay", [key, TOKENS[token], to.address, amount, args.ref, deadline]);

    const request = await record(ctx, p, { businessId: ctx.business.id, requestKey: key, fn: "agentAutoPay", requester: p.address, token, amount, supplier: to.address, ref: i.invoice, deadline: new Date(Number(deadline) * 1000) }, { details: { supplierName: to.name, by: "agent" } });
    await deps.enqueue({ requestId: request.id, intent: { kind: "one_sig", gov: ctx.gov, signer: p.signer_ref, fn: "agentAutoPay", args } });
    return { request, fn: "agentAutoPay", next: `auto-paying ${fromUnits(token, amount)} ${token} to ${to.name}` };
  }

  // ------------------------------------------------------------ swaps
  /** Staff → swap (one approver). Agent → agentSwap (one signature, small, agent-allowed pools only). */
  async function swap(actor: Actor, i: { tokenIn: string; tokenOut: string; amountIn: string; reason?: string; idempotencyKey?: string }): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = ctx.principal;
    if (!p) throw new Rejected("MissingRole", "the owner approves and releases swaps but does not request them: a team member with the REQUESTER role makes the request");
    const isAgent = kindOf(p) === "agent";
    needRole(ctx, isAgent ? "AI_AGENT" : "REQUESTER");
    const { key, existing } = await newKey(ctx, i.idempotencyKey);
    if (existing) return { request: existing, fn: existing.fn, next: "already requested" };

    const tIn = tokenSymbol(i.tokenIn), tOut = tokenSymbol(i.tokenOut);
    const amountIn = toUnits(tIn, i.amountIn);
    const fn = isAgent ? "agentSwap" : "swap";
    // Guarded pool first; vaults from the V1 factory only allow the plain one. None allowed → the preflight says PoolNotAllowed.
    const candidates = poolCandidates(tIn, tOut);
    const vr = vaultReader(client, ctx.vault);
    let pool = candidates[0]!;
    for (const c of candidates) if (await vr.poolAllowed(c.key, isAgent)) { pool = c; break; }
    const deadline = await deadlineOf(ctx, fn);
    // Simulating a staff swap now only checks caps, pool and budget: the price is re-checked at execution (slippage + oracle floor).
    await preflight(client, ctx.gov, ctx.vault, fn, [key, pool.key, pool.zeroForOne, amountIn, deadline]);

    const args = { requestKey: key, key: lowerKey(pool.key), zeroForOne: pool.zeroForOne, amountIn, deadline };
    const request = await record(ctx, p, { businessId: ctx.business.id, requestKey: key, fn, requester: p.address, token: tIn, amount: amountIn, deadline: new Date(Number(deadline) * 1000) }, { tokenOut: tOut, reason: i.reason, details: { pool: pool.name, guarded: pool.guarded, by: p.kind } });
    await deps.enqueue({ requestId: request.id, intent: isAgent ? { kind: "one_sig", gov: ctx.gov, signer: p.signer_ref, fn, args } : { kind: "request", gov: ctx.gov, signer: p.signer_ref, fn, args } });
    const human = `${fromUnits(tIn, amountIn)} ${tIn} → ${tOut}`;
    return { request, fn, next: isAgent ? `swapping ${human}` : `${human} needs one approver` };
  }

  // ------------------------------------------------------------ decisions on a pending request
  async function pendingOf(ctx: Ctx, requestId: string) {
    const req = await db.requestById(sql, requestId);
    if (!req || req.business_id !== ctx.business.id) throw new Rejected("UnknownRequest", "no such request");
    if (req.status !== "PENDING" || req.blox_tx_id === null) throw new Rejected("NotPending", `request is ${req.status.toLowerCase()}`);
    if (req.deadline && req.deadline.getTime() < Date.now()) throw new Rejected("Expired", "the request expired");
    return req as db.RequestRow & { blox_tx_id: bigint };
  }

  /** One-click approve (FAST_APPROVER) of pay / agentPay / swap. Nobody approves their own request. */
  async function approve(actor: Actor, requestId: string): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = needRole(ctx, "FAST_APPROVER");
    const req = await pendingOf(ctx, requestId);
    if (!APPROVABLE.has(req.fn)) throw new Rejected("NotApprovable", `${req.fn} is not approved this way`);
    if (req.requester.toLowerCase() === p.address.toLowerCase()) throw new Rejected("SelfApproval", "you can't approve your own request");
    if (req.fn === "swap") await repreflightSwap(ctx, req);
    await db.audit(sql, { businessId: ctx.business.id, actor: p.name, action: "approve.clicked", source: "orchestrator", payload: { requestId, txId: req.blox_tx_id } });
    await deps.enqueue({ requestId, intent: { kind: "approve", gov: ctx.gov, signer: p.signer_ref, txId: req.blox_tx_id } });
    return { request: req, fn: req.fn, next: "approving" };
  }

  /**
   * The approval executes the swap at today's pool price. Between request and approval the pool can drift past the
   * guard hook's deviation limit or the adapter's oracle floor; re-simulate so the approver gets the reason now and
   * the request stays PENDING (approve again after a rebalance) instead of a FAILED tx.
   */
  async function repreflightSwap(ctx: Ctx, req: db.RequestRow & { blox_tx_id: bigint }) {
    const tIn = tokenSymbol(req.token ?? ""), tOut = tokenSymbol(req.token_out ?? "");
    const d = req.details as { pool?: string; guarded?: boolean };
    const pool = poolCandidates(tIn, tOut).find((c) => c.name === d.pool && c.guarded === (d.guarded ?? true));
    if (!pool || req.amount === null || !req.deadline) return; // older rows without pool details: the chain decides
    const deadline = BigInt(Math.floor(req.deadline.getTime() / 1000));
    await preflight(client, ctx.gov, ctx.vault, "swap", [req.request_key as Hex, pool.key, pool.zeroForOne, req.amount, deadline]);
  }

  /** Reject (FAST_APPROVER) = signed cancel of a signed-path request. */
  async function reject(actor: Actor, requestId: string, reason?: string): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = needRole(ctx, "FAST_APPROVER");
    const req = await pendingOf(ctx, requestId);
    if (!APPROVABLE.has(req.fn)) throw new Rejected("NotApprovable", `${req.fn} is vetoed, not rejected`);
    return cancel(ctx, p, req, "reject", reason);
  }

  /** Veto (VETOER) = signed cancel of a payLarge inside its time-lock window. */
  async function veto(actor: Actor, requestId: string, reason?: string): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = needRole(ctx, "VETOER");
    const req = await pendingOf(ctx, requestId);
    if (!VETOABLE.has(req.fn)) throw new Rejected("NotVetoable", `${req.fn} has no veto window`);
    if (req.release_at && req.release_at.getTime() <= Date.now()) {
      // Still cancellable on-chain until released, but say so: the owner may be releasing it right now.
      await db.audit(sql, { businessId: ctx.business.id, actor: p.name, action: "veto.after_window", source: "orchestrator", payload: { requestId } });
    }
    return cancel(ctx, p, req, "veto", reason);
  }

  async function cancel(ctx: Ctx, p: db.Principal, req: db.RequestRow & { blox_tx_id: bigint }, what: "reject" | "veto", reason?: string): Promise<Accepted> {
    if (reason) await db.setRequestDetails(sql, req.id, { details: { [`${what}Reason`]: reason, [`${what}By`]: p.name } });
    await db.audit(sql, { businessId: ctx.business.id, actor: p.name, action: `${what}.clicked`, source: "orchestrator", payload: { requestId: req.id, txId: req.blox_tx_id, reason } });
    await deps.enqueue({ requestId: req.id, intent: { kind: "cancel", gov: ctx.gov, signer: p.signer_ref, txId: req.blox_tx_id } });
    return { request: req, fn: req.fn, next: what === "veto" ? "vetoing" : "rejecting" };
  }

  // ------------------------------------------------------------ emergency
  /** GUARDIAN pause: one signature, instant. Unpause is an owner request behind the account's time lock. */
  async function pause(actor: Actor, reason?: string): Promise<Accepted> {
    const ctx = await resolve(actor);
    const p = needRole(ctx, "GUARDIAN");
    await preflight(client, ctx.gov, ctx.vault, "pause", []);
    const { key } = await newKey(ctx);
    const request = await record(ctx, p, { businessId: ctx.business.id, requestKey: key, fn: "pause", requester: p.address }, { reason });
    await deps.enqueue({ requestId: request.id, intent: { kind: "one_sig", gov: ctx.gov, signer: p.signer_ref, fn: "pause", args: {} } });
    return { request, fn: "pause", next: "pausing the treasury" };
  }

  // ------------------------------------------------------------ owner (passkey in the portal)
  /** A config change or unpause: returns the unsigned executeWithTimeLock for the owner's passkey. */
  async function ownerRequest<F extends OwnerFn>(actor: Actor, fn: F, args: VaultArgs<F>, reason?: string): Promise<{ request: db.RequestRow; tx: UnsignedTx }> {
    if (!(OWNER_FNS as readonly string[]).includes(fn)) throw new Rejected("NotOwnerFn", `${fn} is not an owner action`);
    const ctx = await resolve(actor);
    if (!ctx.isOwner) throw new Rejected("MissingRole", "only the owner (passkey) changes settings");
    const { key } = await newKey(ctx);
    const request = await record(ctx, { name: "owner", address: ctx.business.owner_wallet }, { businessId: ctx.business.id, requestKey: key, fn, requester: ctx.business.owner_wallet }, { reason, details: { args: args as unknown as Record<string, unknown> } });
    return { request, tx: unsignedRequest(ctx.gov, vaultCall(ctx.vault, fn as VaultFn, args as any)) };
  }

  /** The portal reports the hash it broadcast; we wait for the record and mark PENDING (txId, releaseAt). */
  async function trackOwnerTx(actor: Actor, requestId: string, hash: Hex): Promise<db.RequestRow> {
    const ctx = await resolve(actor);
    const req = await db.requestById(sql, requestId);
    if (!req || req.business_id !== ctx.business.id) throw new Rejected("UnknownRequest", "no such request");
    await db.setRequestStatus(sql, req.id, "REQUESTED");
    const s = await settle(client, ctx.gov, hash);
    if (s.txId === undefined) throw new Error(`owner tx ${hash} created no Bloxchain record`);
    const rec = await new GuardController(client as any, undefined, ctx.gov, CHAIN).getTransaction(s.txId, ctx.business.owner_wallet as Address);
    await db.audit(sql, { businessId: ctx.business.id, actor: "owner", action: `owner.request.${req.fn}`, source: "orchestrator", payload: { requestId, hash, txId: s.txId } });
    return (await db.setRequestStatus(sql, req.id, "PENDING", { bloxTxId: s.txId, releaseAt: new Date(Number(rec.releaseTime) * 1000) }))!;
  }

  /** After the time lock: the owner's approveTimeLockExecution (payLarge, setters, unpause). The Indexer marks the outcome. */
  async function releaseTx(actor: Actor, requestId: string): Promise<UnsignedTx> {
    const ctx = await resolve(actor);
    if (!ctx.isOwner) throw new Rejected("MissingRole", "only the owner releases");
    const req = await pendingOf(ctx, requestId);
    if (req.release_at && req.release_at.getTime() > Date.now()) throw new Rejected("BeforeReleaseTime", `the veto window ends ${req.release_at.toISOString()}`);
    const rec = await new GuardController(client as any, undefined, ctx.gov, CHAIN).getTransaction(req.blox_tx_id, ctx.business.owner_wallet as Address);
    return unsignedRelease(ctx.gov, req.blox_tx_id, BigInt(rec.params.gasLimit));
  }

  /** Owner cancels one of their own pending time-locked requests (a setter they changed their mind on). */
  async function ownerCancelTx(actor: Actor, requestId: string): Promise<UnsignedTx> {
    const ctx = await resolve(actor);
    if (!ctx.isOwner) throw new Rejected("MissingRole", "only the owner");
    const req = await pendingOf(ctx, requestId);
    return unsignedCancel(ctx.gov, req.blox_tx_id);
  }

  // ------------------------------------------------------------ time lock (owner, one passkey signature)
  /**
   * Step 1: build the TIMELOCK_UPDATE meta-tx for the owner's passkey. One period covers every delayed path;
   * the change is instant and only affects requests made after it. Shortening it is flagged for an alert.
   */
  async function timeLockChange(actor: Actor, seconds: bigint, reason?: string) {
    const ctx = await resolve(actor);
    if (!ctx.isOwner) throw new Rejected("MissingRole", "only the owner changes the time lock");
    try {
      checkTimeLock(seconds);
    } catch {
      throw new Rejected("BadTimeLock", "the time lock must be between 1 and 90 days");
    }
    const current = await timeLockOf(ctx);
    if (current === seconds) throw new Rejected("NoChange", `the time lock is already ${formatTimeLock(current)}`);
    const owner = ctx.business.owner_wallet as Address;
    const prepared = await new Blox(client, ctx.gov).prepareNew(owner, timeLockUpdateCall(ctx.gov, seconds), TIME_LOCK_UPDATE_HANDLER);
    const { key } = await newKey(ctx);
    const change = { from: current.toString(), to: seconds.toString(), shortens: seconds < current };
    const request = await record(ctx, { name: "owner", address: owner }, { businessId: ctx.business.id, requestKey: key, fn: "setTimeLock", requester: owner }, { reason, details: { timeLock: change, unsigned: toWire(prepared.unsigned) } });
    return {
      request,
      digest: prepared.digest,
      typedData: prepared.typedData,
      next: `sign to change the time lock from ${formatTimeLock(current)} to ${formatTimeLock(seconds)}${change.shortens ? " (shorter: everyone is alerted)" : ""}`,
    };
  }

  /** Step 2: the portal returns the passkey signature; we check it recovers to the owner and hand it to the Relayer. */
  async function timeLockSubmit(actor: Actor, requestId: string, signature: Hex): Promise<Accepted> {
    const ctx = await resolve(actor);
    if (!ctx.isOwner) throw new Rejected("MissingRole", "only the owner changes the time lock");
    const req = await db.requestById(sql, requestId);
    if (!req || req.business_id !== ctx.business.id || req.fn !== "setTimeLock") throw new Rejected("UnknownRequest", "no such time-lock change");
    if (req.status !== "NEW") throw new Rejected("NotPending", `request is ${req.status.toLowerCase()}`);
    const unsigned = fromWire<Parameters<Blox["finalize"]>[0]["unsigned"]>(req.details.unsigned as string);
    let metaTx;
    try {
      metaTx = await new Blox(client, ctx.gov).finalize({ unsigned } as any, signature);
    } catch {
      throw new Rejected("BadSignature", "the signature is not the owner's for this change");
    }
    const change = req.details.timeLock as { from: string; to: string; shortens: boolean };
    // The alert: Slack posts every *.signed time-lock audit event to the approvals channel; a shorter lock is flagged.
    await db.audit(sql, { businessId: ctx.business.id, actor: "owner", action: change.shortens ? "timelock.shorten.signed" : "timelock.change.signed", source: "orchestrator", payload: { requestId, ...change } });
    await deps.enqueue({ requestId, intent: { kind: "presigned", gov: ctx.gov, signer: `owner:${ctx.business.owner_wallet.toLowerCase()}`, op: "timeLockUpdate", metaTx } });
    return { request: req, fn: "setTimeLock", next: `changing the time lock to ${formatTimeLock(BigInt(change.to))}` };
  }

  // ------------------------------------------------------------ views (Slack home tab, MCP tools)
  async function overview(actor: Actor) {
    const ctx = await resolve(actor);
    const r = vaultReader(client, ctx.vault);
    const tokens = Object.keys(TOKENS) as TokenSymbol[];
    const [paused, autoPayEnabled, timeLock, rows] = await Promise.all([
      r.paused(),
      r.autoPayEnabled(),
      timeLockOf(ctx),
      Promise.all(
        tokens.map(async (t) => {
          const [balance, policy, ...spent] = await Promise.all([r.balance(t), r.policy(t), ...BUCKETS.map((b) => r.spentToday(b.kind, t))]);
          const left = (limit: bigint, used: bigint) => fromUnits(t, limit > used ? limit - used : 0n);
          // Spec §7.1 / §13.3 get_policy: per-token caps and what is left today in every budget.
          return {
            token: t,
            balance: fromUnits(t, balance),
            enabled: policy.enabled,
            caps: {
              pay: fromUnits(t, policy.fastCap),
              agentPay: fromUnits(t, policy.agentCap),
              autoPay: fromUnits(t, policy.autoCap),
              swap: fromUnits(t, policy.swapCap),
              agentSwap: fromUnits(t, policy.agentSwapCap),
            },
            leftToday: Object.fromEntries(BUCKETS.map((b, i) => [b.name, left(policy[b.limit] as bigint, spent[i])])) as Record<(typeof BUCKETS)[number]["name"], string>,
            dailyLimit: Object.fromEntries(BUCKETS.map((b) => [b.name, fromUnits(t, policy[b.limit] as bigint)])) as Record<(typeof BUCKETS)[number]["name"], string>,
          };
        }),
      ),
    ]);
    // Spec §13.3 list_suppliers: auto-pay suppliers show what is left of their monthly cap, per token.
    const suppliers = await Promise.all(
      (await db.listSuppliers(sql, ctx.business.id)).map(async (s) => {
        const monthLeft: Record<string, string> = {};
        const monthCap: Record<string, string> = {};
        if (s.auto_pay)
          for (const t of tokens) {
            const [cap, used] = await Promise.all([r.autoPayMonthlyCap(s.address as Address, t), r.autoPaidThisMonth(s.address as Address, t)]);
            if (cap > 0n) {
              monthLeft[t] = fromUnits(t, cap > used ? cap - used : 0n);
              monthCap[t] = fromUnits(t, cap);
            }
          }
        return { name: s.name, address: s.address, autoPay: s.auto_pay, monthLeft, monthCap };
      }),
    );
    const pending = (await db.openRequests(sql, ctx.business.id)).map(describe);
    const swapGuard = await guardView(ctx);
    // USD per whole token: stables are $1 on testnet, ETH from the hook's Chainlink read (18-dec USD).
    const ethUsd = Number((await guardReader(client).usdValue(TOKENS.ETH, 10n ** 18n).catch(() => 0n)) / 10n ** 12n) / 1e6;
    const prices = { USDC: 1, OpenUSD: 1, ETH: ethUsd };
    return { business: ctx.business.slug, vault: ctx.vault, gov: ctx.gov, role: ctx.isOwner ? "owner" : "member", roles: ctx.principal?.roles ?? [], prices, paused, autoPayEnabled, timeLock: { seconds: timeLock, text: formatTimeLock(timeLock) }, tokens: rows, suppliers, swapGuard, pending };
  }

  /**
   * TreasuryGuardHook as the vault sees it: the hook's fixed limits, each guarded pool's live distance from Chainlink
   * (with whether staff / the agent may use it), and when the agent may swap again.
   */
  async function guardView(ctx: Ctx) {
    const g = guardReader(client);
    const vr = vaultReader(client, ctx.vault);
    const [limits, agentReadyAt, pools] = await Promise.all([
      g.limits(),
      g.agentReadyAt(ctx.vault),
      Promise.all(
        Object.entries(POOLS).map(async ([name, key]) => {
          const [deviationBps, staff, agent] = await Promise.all([g.deviationBps(key), vr.poolAllowed(key, false), vr.poolAllowed(key, true)]);
          return { name, guarded: isGuardedPool(key), deviationBps, staffAllowed: staff, agentAllowed: agent };
        }),
      ),
    ]);
    const now = await chainNow();
    return {
      hook: limits.hook,
      maxDeviationBps: limits.maxDeviationBps,
      maxSwapUsd: (limits.maxSwapUsd / 10n ** 18n).toString(),
      agentCooldownSec: Number(limits.agentCooldownSec),
      agentReadyIn: agentReadyAt > now ? Number(agentReadyAt - now) : 0,
      pools: pools.map((p) => ({ ...p, tradable: Math.abs(p.deviationBps) <= limits.maxDeviationBps })),
    };
  }

  /**
   * A refused attempt (over a cap, unknown supplier, missing role …) never reaches the chain or the request table;
   * record it in the business's activity so the portal shows what an agent or teammate tried and why it was refused.
   */
  async function noteRefusal(actor: Actor, action: string, input: Record<string, unknown>, code: string, reason: string) {
    if (!REFUSAL_LOGGED.has(action)) return;
    let ctx: Ctx;
    try {
      ctx = await resolve(actor);
    } catch {
      return; // not a member of any treasury: nothing to attach it to
    }
    const pick = (k: string) => (typeof input[k] === "string" || typeof input[k] === "number" ? String(input[k]) : undefined);
    const tried = Object.fromEntries(["to", "token", "amount", "invoice", "tokenIn", "tokenOut", "amountIn", "requestId"].flatMap((k) => (pick(k) ? [[k, pick(k)]] : [])));
    await db.audit(sql, { businessId: ctx.business.id, actor: ctx.principal?.name ?? "owner", action: `refused.${action}`, source: "orchestrator", payload: { code, reason, by: ctx.principal?.kind ?? "owner", ...tried } });
  }

  return { resolve, requestPayment, autoPay, swap, approve, reject, veto, pause, ownerRequest, trackOwnerTx, releaseTx, ownerCancelTx, timeLockChange, timeLockSubmit, overview, noteRefusal };
}
export type Orchestrator = ReturnType<typeof createOrchestrator>;

/** The vault's daily budgets (KIND_* buckets) and which policy limit caps each one. */
const BUCKETS = [
  { name: "payments", kind: KIND.PAY, limit: "dailyLimit" },
  { name: "agentPay", kind: KIND.AGENT, limit: "agentDailyLimit" },
  { name: "autoPay", kind: KIND.AUTO, limit: "autoDailyLimit" },
  { name: "swaps", kind: KIND.SWAP, limit: "dailySwapLimit" },
  { name: "agentSwaps", kind: KIND.AGENT_SWAP, limit: "agentDailySwapLimit" },
] as const;

/** A request in plain fields (Slack card, MCP result). */
export function describe(r: db.RequestRow) {
  const token = r.token as TokenSymbol | null;
  return {
    id: r.id,
    fn: r.fn,
    status: r.status,
    amount: token && r.amount !== null ? `${fromUnits(token, r.amount)} ${token}` : undefined,
    tokenOut: r.token_out ?? undefined,
    supplier: (r.details?.supplierName as string | undefined) ?? r.supplier ?? undefined,
    ref: r.ref ?? undefined,
    reason: r.reason ?? undefined,
    txId: r.blox_tx_id?.toString(),
    releaseAt: r.release_at?.toISOString(),
    error: r.error ?? undefined,
  };
}

const lowerKey = (k: { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string }) => ({
  currency0: k.currency0.toLowerCase(),
  currency1: k.currency1.toLowerCase(),
  fee: k.fee,
  tickSpacing: k.tickSpacing,
  hooks: k.hooks.toLowerCase(),
});

export { symbolOf };
