// Names a raw transaction for the Transactions tab: a machine tag ("set_recipient.request", "pay.submit",
// "gas.fund") and a line a person reads ("Request: add supplier 0xA2fB…28E1"). Pure: calldata in, words out.
//
// Shapes we see for a business:
//   to 0xGov  executeWithTimeLock(target, value, selector, params …)      owner request (time-locked setters)
//             approveTimeLockExecution(txId) / cancelTimeLockExecution     owner release / cancel
//             requestAndApproveExecution(metaTx)                           broadcaster submits a signed one-sig action
//             approve/cancelTimeLockExecutionWithMetaTx(metaTx)            broadcaster submits a signed approval/veto
//             guard/role config batches, time lock / recovery / broadcaster / ownership updates
//   to the Bloxchain factory  cloneBloxDeterministic                       the account mint
//   to a token  transfer(vault, n)                                         a deposit;  OpenUSD.mint → faucet
//   no data     plain ETH                                                  gas funding
import { decodeFunctionData, formatUnits, getAddress, type Abi, type Address, type Hex } from "viem";
import { basicAccountAbi, basicFactoryAbi, erc20Abi } from "@bloxchain/sdk/abi";
import { BusinessFactoryAbi } from "./abi/BusinessFactory.ts";
import { BusinessTreasuryAbi } from "./abi/BusinessTreasury.ts";
import { OpenUSDAbi } from "./abi/OpenUSD.ts";
import { DECIMALS, TOKENS, type TokenSymbol } from "./constants.ts";

export interface TxShape {
  from: Address;
  to: Address | null;
  input: Hex;
  value: bigint;
}
export interface TxLabelContext {
  gov: Address;
  vault?: Address | null;
  /** Names for addresses we know: owner, team wallets, suppliers, the relayer … (any case). */
  names?: Record<string, string>;
  /** The vault function of the linked request, when the call itself doesn't carry it (owner release/cancel by txId). */
  fnHint?: string;
}
export interface TxLabel {
  tag: string;
  label: string;
  /** The vault (or factory) function the tx carries, and its decoded args, when there is one. */
  inner?: { fn: string; args: Record<string, string> };
  /** The Bloxchain record id the call names (release / cancel). */
  txId?: string;
}

const eq = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const snake = (fn: string) => fn.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

const symbolOf = (token: string): TokenSymbol | undefined =>
  (Object.keys(TOKENS) as TokenSymbol[]).find((s) => eq(TOKENS[s], token));
const amount = (token: string, n: bigint) => {
  const s = symbolOf(token);
  return s ? `${Number(formatUnits(n, DECIMALS[s])).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${s}` : `${n} units of ${short(token)}`;
};

function safeDecode(abi: Abi, data: Hex) {
  try {
    return decodeFunctionData({ abi, data });
  } catch {
    return undefined;
  }
}

/** A vault / factory call carried inside a Bloxchain record: its name and a human phrase. */
function innerCall(selector: Hex, params: Hex, who: (a: string) => string): TxLabel["inner"] & { phrase: string } {
  const data = (selector + params.slice(2)) as Hex;
  const d = safeDecode(BusinessTreasuryAbi as Abi, data) ?? safeDecode(BusinessFactoryAbi as Abi, data);
  if (!d) return { fn: selector, args: {}, phrase: `call ${selector}` };
  const a = (d.args ?? []) as readonly unknown[];
  const fn = d.functionName;
  const args: Record<string, string> = {};
  let phrase = fn;
  switch (fn) {
    case "setRecipient":
      args.supplier = getAddress(a[0] as string);
      args.allow = String(a[1]);
      phrase = `${a[1] ? "add" : "remove"} supplier ${who(a[0] as string)}`;
      break;
    case "pay":
    case "payLarge":
    case "agentPay":
    case "agentAutoPay":
      args.token = a[1] as string;
      args.to = getAddress(a[2] as string);
      args.amount = String(a[3]);
      phrase = `${fn === "pay" || fn === "payLarge" ? "pay" : fn === "agentPay" ? "agent pays" : "auto-pay"} ${amount(a[1] as string, a[3] as bigint)} to ${who(a[2] as string)}`;
      break;
    case "swap":
    case "agentSwap": {
      const key = a[1] as { currency0: string; currency1: string };
      const [tin, tout] = a[2] ? [key.currency0, key.currency1] : [key.currency1, key.currency0];
      const name = (t: string) => symbolOf(t) ?? short(t);
      args.tokenIn = tin;
      args.tokenOut = tout;
      args.amountIn = String(a[3]);
      phrase = `${fn === "swap" ? "swap" : "agent swap"} ${amount(tin, a[3] as bigint)} → ${name(tout)}`;
      break;
    }
    case "setTokenPolicy": {
      const s = symbolOf(a[0] as string);
      args.token = a[0] as string;
      phrase = `change ${s ?? short(a[0] as string)} limits`;
      break;
    }
    case "setAutoPay":
      args.supplier = getAddress(a[1] as string);
      phrase = `${a[0] ? "auto-pay" : "turn off auto-pay"} for ${who(a[1] as string)}`;
      break;
    case "setPool":
      phrase = "allow a swap pool";
      break;
    case "setSwapParams":
      phrase = `swap settings (slippage ${a[0]} bps, ${a[1]} agent swaps/day)`;
      break;
    case "setAdapter":
      phrase = "change swap adapter";
      break;
    case "pause":
      phrase = "pause the treasury";
      break;
    case "unpause":
      phrase = "unpause the treasury";
      break;
    case "createBusiness":
      phrase = "create the treasury vault";
      break;
  }
  return { fn, args, phrase };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const ACCOUNT_OPS: Record<string, [string, string]> = {
  guardConfigBatchRequestAndApprove: ["setup.guard_config", "Account setup: allowed functions"],
  executeGuardConfigBatch: ["setup.guard_config", "Account setup: allowed functions"],
  roleConfigBatchRequestAndApprove: ["setup.role_config", "Account setup: team roles"],
  executeRoleConfigBatch: ["setup.role_config", "Account setup: team roles"],
  updateTimeLockRequestAndApprove: ["settings.time_lock", "Change the veto window"],
  updateRecoveryRequestAndApprove: ["settings.recovery", "Change the recovery address"],
  updateBroadcasterRequest: ["settings.broadcaster.request", "Request: change broadcaster"],
  updateBroadcasterDelayedApproval: ["settings.broadcaster.release", "Release: change broadcaster"],
  updateBroadcasterApprovalWithMetaTx: ["settings.broadcaster.approve", "Approve: change broadcaster"],
  updateBroadcasterCancellation: ["settings.broadcaster.cancel", "Cancel: change broadcaster"],
  updateBroadcasterCancellationWithMetaTx: ["settings.broadcaster.cancel", "Cancel: change broadcaster"],
  transferOwnershipRequest: ["settings.owner_transfer.request", "Request: transfer ownership"],
  transferOwnershipDelayedApproval: ["settings.owner_transfer.release", "Release: transfer ownership"],
  transferOwnershipApprovalWithMetaTx: ["settings.owner_transfer.approve", "Approve: transfer ownership"],
  transferOwnershipCancellation: ["settings.owner_transfer.cancel", "Cancel: transfer ownership"],
  transferOwnershipCancellationWithMetaTx: ["settings.owner_transfer.cancel", "Cancel: transfer ownership"],
};

export function labelTx(tx: TxShape, ctx: TxLabelContext): TxLabel {
  const names = new Map(Object.entries(ctx.names ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (ctx.vault) names.set(ctx.vault.toLowerCase(), names.get(ctx.vault.toLowerCase()) ?? "the treasury");
  names.set(ctx.gov.toLowerCase(), names.get(ctx.gov.toLowerCase()) ?? "the Bloxchain account");
  const who = (a: string) => names.get(a.toLowerCase()) ?? short(getAddress(a));

  if (!tx.to) return { tag: "call.deploy", label: "Contract deployment" };
  const data = (tx.input ?? "0x") as Hex;

  // plain ETH
  if (data === "0x") {
    const eth = `${Number(formatUnits(tx.value, 18)).toLocaleString("en-US", { maximumFractionDigits: 6 })} ETH`;
    if (eq(tx.to, ctx.vault)) return { tag: "deposit.eth", label: `Deposit ${eth} into the treasury` };
    return { tag: "gas.fund", label: `Gas: ${eth} from ${who(tx.from)} to ${who(tx.to)}` };
  }

  // the business's Bloxchain account
  if (eq(tx.to, ctx.gov)) {
    const d = safeDecode(basicAccountAbi as Abi, data);
    if (!d) return { tag: "call.unknown", label: `Call to the Bloxchain account (${data.slice(0, 10)})` };
    const a = (d.args ?? []) as readonly any[];
    switch (d.functionName) {
      case "executeWithTimeLock":
      case "executeWithPayment": {
        const inner = innerCall(a[2] as Hex, a[3] as Hex, who);
        return { tag: `${snake(inner.fn)}.request`, label: `Request: ${inner.phrase}`, inner: { fn: inner.fn, args: inner.args } };
      }
      case "approveTimeLockExecution":
      case "cancelTimeLockExecution": {
        const verb = d.functionName.startsWith("approve") ? "release" : "cancel";
        const txId = String(a[0]);
        const fn = ctx.fnHint;
        return {
          tag: `${fn ? snake(fn) : "timelock"}.${verb}`,
          label: `${cap(verb)}: ${fn ? snake(fn).replace(/_/g, " ") : "time-locked action"} (#${txId})`,
          txId,
        };
      }
      case "requestAndApproveExecution":
      case "approveTimeLockExecutionWithMetaTx":
      case "cancelTimeLockExecutionWithMetaTx": {
        const rec = a[0]?.txRecord;
        const p = rec?.params;
        const inner = p ? innerCall(p.executionSelector as Hex, p.executionParams as Hex, who) : undefined;
        const verb = d.functionName === "requestAndApproveExecution" ? "submit" : d.functionName.startsWith("approve") ? "approve" : "veto";
        if (inner?.fn === "createBusiness") return { tag: "setup.create_vault", label: "Account setup: create the treasury vault", inner: { fn: inner.fn, args: inner.args } };
        const fn = inner?.fn ?? ctx.fnHint ?? "action";
        const phrase = inner?.phrase ?? snake(fn).replace(/_/g, " ");
        const label = verb === "submit" ? cap(phrase) : `${cap(verb)}: ${phrase}`;
        return {
          tag: `${snake(fn)}.${verb}`,
          label,
          ...(inner ? { inner: { fn: inner.fn, args: inner.args } } : {}),
          ...(rec?.txId !== undefined && rec.txId !== 0n ? { txId: String(rec.txId) } : {}),
        };
      }
      default: {
        const op = ACCOUNT_OPS[d.functionName];
        if (op) return { tag: op[0], label: op[1] };
        return { tag: `call.${snake(d.functionName)}`, label: `Bloxchain account: ${d.functionName}` };
      }
    }
  }

  // the Bloxchain factory (account mint)
  const f = safeDecode(basicFactoryAbi as Abi, data);
  if (f && (f.functionName === "cloneBloxDeterministic" || f.functionName === "cloneBlox"))
    return { tag: "setup.mint_account", label: "Account setup: mint the Bloxchain account" };

  // tokens
  const t = safeDecode(erc20Abi as Abi, data);
  if (t && t.functionName === "transfer") {
    const [to, n] = t.args as readonly [Address, bigint];
    if (eq(to, ctx.vault)) return { tag: "deposit.token", label: `Deposit ${amount(tx.to, n)} into the treasury` };
    return { tag: "token.transfer", label: `Send ${amount(tx.to, n)} to ${who(to)}` };
  }
  const m = safeDecode(OpenUSDAbi as Abi, data);
  if (m && m.functionName === "mint") {
    const [to, n] = m.args as readonly [Address, bigint];
    return { tag: "faucet.mint", label: `Test tokens: ${amount(tx.to, n)} to ${who(to)}` };
  }
  return { tag: "call.unknown", label: `Call to ${who(tx.to)} (${data.slice(0, 10)})` };
}
