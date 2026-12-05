// Every write goes through `settle`: a mined receipt says nothing — the inner Bloxchain record can be FAILED
// while the outer tx is "success". FAILED → InnerFailedError with the vault's custom error decoded.
import { decodeErrorResult, type Address, type Hex, type TransactionReceipt } from "viem";
import type { ReadClient } from "./constants.ts";
import { ALL_ERROR_ABI, readInnerOutcomes, txIdFromReceipt, type InnerTxOutcome } from "@bloxchain/sdk";
import { BusinessTreasuryAbi } from "./abi/BusinessTreasury.ts";
import { BusinessFactoryAbi } from "./abi/BusinessFactory.ts";
import { UniswapV4AdapterAbi } from "./abi/UniswapV4Adapter.ts";
import { TreasuryGuardHookAbi } from "./abi/TreasuryGuardHook.ts";

/** Errors any guarded call can surface: our contracts first, then every Bloxchain error. */
export const ERROR_ABI = [
  ...BusinessTreasuryAbi.filter((x) => x.type === "error"),
  ...BusinessFactoryAbi.filter((x) => x.type === "error"),
  ...UniswapV4AdapterAbi.filter((x) => x.type === "error"),
  ...TreasuryGuardHookAbi.filter((x) => x.type === "error"), // re-thrown unwrapped by the adapter
  ...(ALL_ERROR_ABI as readonly any[]),
] as readonly any[];

export const OUT_OF_GAS = "OutOfGasOrEmptyRevert";

export interface DecodedError {
  name: string;
  args: readonly unknown[];
  raw: Hex;
}
/** Decode revert data. Empty data almost always means the inner gasLimit was too small. */
export function decodeRevert(data: Hex | undefined): DecodedError {
  if (!data || data === "0x") return { name: OUT_OF_GAS, args: [], raw: "0x" };
  try {
    const e = decodeErrorResult({ abi: ERROR_ABI, data });
    return { name: e.errorName, args: (e.args ?? []) as readonly unknown[], raw: data };
  } catch {
    return { name: `Unknown(${data.slice(0, 10)})`, args: [], raw: data };
  }
}

export interface Outcome extends InnerTxOutcome {
  error?: DecodedError;
}
export interface Settled {
  hash: Hex;
  receipt: TransactionReceipt;
  gasUsed: bigint;
  /** The ledger txId this tx created or touched (undefined if none). */
  txId?: bigint;
  /** Terminal records (COMPLETED / FAILED / CANCELLED). Empty for a bare on-chain request (PENDING). */
  outcomes: Outcome[];
}

export class InnerFailedError extends Error {
  override readonly name = "InnerFailedError";
  constructor(
    readonly settled: Settled,
    readonly failure: Outcome,
  ) {
    super(`inner txId ${failure.txId} FAILED: ${failure.error?.name ?? "?"}${failure.error?.args.length ? `(${failure.error.args.join(", ")})` : ""} [tx ${settled.hash}]`);
  }
  get errorName() {
    return this.failure.error?.name ?? "";
  }
}
export class OuterRevertError extends Error {
  override readonly name = "OuterRevertError";
  constructor(readonly receipt: TransactionReceipt) {
    super(`tx ${receipt.transactionHash} reverted`);
  }
}

/** Wait for `hash`, read the inner records on `gov`, throw if any FAILED (or CANCELLED with failOnCancelled). */
export async function settle(
  client: ReadClient,
  gov: Address,
  hash: Hex,
  opts: { failOnCancelled?: boolean; allowFailed?: boolean } = {},
): Promise<Settled> {
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new OuterRevertError(receipt);
  const outcomes: Outcome[] = readInnerOutcomes(receipt, { address: gov }).map((o) => ({
    ...o,
    error: o.statusName === "FAILED" ? decodeRevert(o.result) : undefined,
  }));
  let txId: bigint | undefined;
  try {
    txId = txIdFromReceipt(receipt, { address: gov });
  } catch {
    txId = undefined; // batch touching several records
  }
  const settled: Settled = { hash, receipt, gasUsed: receipt.gasUsed, txId, outcomes };
  if (!opts.allowFailed) {
    const bad = outcomes.find((o) => o.statusName === "FAILED" || (opts.failOnCancelled && o.statusName === "CANCELLED"));
    if (bad) throw new InnerFailedError(settled, bad);
  }
  return settled;
}
