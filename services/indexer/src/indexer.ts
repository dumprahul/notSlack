// Indexer: the only writer of terminal request statuses. For every business account it reads Bloxchain
// `TransactionEvent` logs since its cursor, takes the terminal records (COMPLETED / FAILED / CANCELLED),
// decodes failures with the vault ABI, and updates `request` + `execution`. Then it emits a Slack update.
//
// Matching: by (business, txId); if the txId is new (one-sig ops create their record and finish in one tx),
// by the broadcast hash the Relayer recorded before the tx was mined.
import type { Address, Hex, Log } from "viem";
import { readInnerOutcomes } from "@bloxchain/sdk";
import { decodeGuardedSwaps, decodeRevert, type ReadClient } from "@notslack/blox";
import * as db from "@notslack/db";

export interface StatusUpdate {
  requestId: string;
  businessId: string;
  /** Vault function or account op (pay, payLarge, setTimeLock …): Slack picks the card from it. */
  fn: string;
  status: "COMPLETED" | "FAILED" | "CANCELLED";
  txId: bigint;
  txHash: Hex;
  error?: string;
  /** Swaps through a TreasuryGuardHook pool: what the pool actually paid out (from the hook's GuardedSwap event). */
  swap?: { amountIn: bigint; amountOut: bigint; tickAfter: number };
}

const SWAP_FNS = new Set(["swap", "agentSwap"]);

export interface IndexerDeps {
  sql: db.Sql;
  client: ReadClient;
  /** Slack update sink (BullMQ in prod). */
  notify?: (u: StatusUpdate) => Promise<void>;
  /** Blocks per getLogs call. Our RPC caps eth_getLogs at 200 blocks (≈ 400 s on Base). */
  chunk?: bigint;
  /** Stay this many blocks behind head so the Relayer has recorded its broadcast hash first. */
  confirmations?: bigint;
  /** Where a new account starts if it has no cursor. */
  startBlock?: (gov: Address, head: bigint) => bigint;
  /**
   * Max getLogs chunks per account per tick (default 20 ≈ 4,000 blocks). An account far behind catches up over
   * several ticks instead of starving every account after it in the list (a new business would otherwise wait
   * until every old cursor reached head).
   */
  maxChunksPerTick?: number;
}

const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export function createIndexer(deps: IndexerDeps) {
  const chunk = deps.chunk ?? 200n;
  const confirmations = deps.confirmations ?? 2n;
  const maxChunks = deps.maxChunksPerTick ?? 20;

  async function indexRange(business: db.Business, from: bigint, to: bigint): Promise<StatusUpdate[]> {
    const gov = business.gov_account as Address;
    const logs = await deps.client.getLogs({ address: gov, fromBlock: from, toBlock: to });
    const byTx = new Map<Hex, Log[]>();
    for (const l of logs) {
      const k = l.transactionHash as Hex;
      byTx.set(k, [...(byTx.get(k) ?? []), l as Log]);
    }
    const updates: StatusUpdate[] = [];
    for (const [txHash, txLogs] of byTx) {
      for (const o of readInnerOutcomes(txLogs as any, { address: gov })) {
        if (!TERMINAL.has(o.statusName)) continue;
        const req =
          (await db.requestByTxId(deps.sql, business.id, o.txId)) ?? (await db.requestBySubmittedTx(deps.sql, txHash));
        if (!req) {
          await db.audit(deps.sql, { businessId: business.id, actor: "indexer", action: "indexer.unmatched", source: "indexer", payload: { txId: o.txId, txHash, status: o.statusName } });
          continue;
        }
        if (TERMINAL.has(req.status)) continue; // already indexed (replayed range)
        const error = o.statusName === "FAILED" ? decodeRevert(o.result).name : undefined;
        const block = txLogs[0].blockNumber as bigint;
        await db.recordExecution(deps.sql, { requestId: req.id, txHash, block, innerStatus: o.statusName, error });
        const updated = await db.setRequestStatus(deps.sql, req.id, o.statusName as StatusUpdate["status"], { bloxTxId: o.txId, error: error ?? null });
        if (!updated) continue;
        const u: StatusUpdate = { requestId: req.id, businessId: business.id, fn: req.fn, status: o.statusName as StatusUpdate["status"], txId: o.txId, txHash, error };
        if (o.statusName === "COMPLETED" && SWAP_FNS.has(req.fn)) u.swap = await guardedSwapOf(txHash, business.vault as Address | null);
        if (u.swap) await db.setRequestDetails(deps.sql, req.id, { details: { amountOut: u.swap.amountOut.toString(), tickAfter: u.swap.tickAfter } });
        await db.audit(deps.sql, { businessId: business.id, actor: "indexer", action: `indexer.${o.statusName.toLowerCase()}`, source: "indexer", payload: u });
        updates.push(u);
      }
    }
    return updates;
  }

  /**
   * The hook's GuardedSwap event lives in the same tx but is emitted by the hook, not 0xGov, so it isn't in the
   * account's logs: read the receipt. Plain (V1) pools emit nothing → undefined.
   */
  async function guardedSwapOf(txHash: Hex, vault: Address | null) {
    if (!deps.client.getTransactionReceipt) return undefined;
    const receipt = await deps.client.getTransactionReceipt({ hash: txHash });
    const [s] = decodeGuardedSwaps(receipt.logs as Log[], vault ? { vault } : {});
    return s ? { amountIn: s.amountIn, amountOut: s.amountOut, tickAfter: s.tickAfter } : undefined;
  }

  /** One pass over every business (at most `maxChunksPerTick` chunks each). Returns the status changes it made. */
  async function tick(): Promise<StatusUpdate[]> {
    const head = (await deps.client.getBlockNumber()) - confirmations;
    const out: StatusUpdate[] = [];
    for (const b of await db.businessesWithGov(deps.sql)) {
      const gov = b.gov_account as Address;
      let from = ((await db.getCursor(deps.sql, gov)) ?? (deps.startBlock?.(gov, head) ?? head) - 1n) + 1n;
      for (let n = 0; from <= head && n < maxChunks; n++) {
        const to = from + chunk - 1n < head ? from + chunk - 1n : head;
        const updates = await indexRange(b, from, to);
        await db.setCursor(deps.sql, gov, to);
        for (const u of updates) await deps.notify?.(u);
        out.push(...updates);
        from = to + 1n;
      }
    }
    return out;
  }

  /** Poll forever (Base Sepolia blocks are 2s). */
  async function run(intervalMs = 4000, signal?: AbortSignal) {
    while (!signal?.aborted) {
      try {
        await tick();
      } catch (e) {
        console.error("indexer tick failed:", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  return { tick, run, indexRange };
}
