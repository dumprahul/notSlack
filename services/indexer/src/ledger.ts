// Ledger: every on-chain transaction of a business, tagged, for the portal's Transactions tab.
//
// For each portal business it walks the chain from the block its 0xGov was created, and collects every tx that
//   · emitted a log from the business's 0xGov or vault (mint, setup batches, owner requests / releases / cancels,
//     broadcaster submits of payments, swaps, approvals, vetoes …), or
//   · moved a supported token into the vault (deposits).
// Each one is labelled (labelTx), linked to its request (by Bloxchain txId, or the broadcast hash the Relayer
// recorded), and upserted into chain_tx with its receipt status and fee. Txs the scan can't see (gas sent to a team
// wallet) are written by the services that send them; the Indexer only fills in their receipts here.
//
// It keeps its own cursor ("ledger:<gov>") so it can backfill history without touching the status indexer's cursor.
import { parseAbiItem, type Address, type Hex, type Log } from "viem";
import { readInnerOutcomes, txIdFromReceipt } from "@bloxchain/sdk";
import { TOKENS, labelTx, type ReadClient } from "@notslack/blox";
import * as db from "@notslack/db";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const ERC20S = [TOKENS.USDC, TOKENS.OpenUSD] as Address[];

export interface LedgerDeps {
  sql: db.Sql;
  client: ReadClient;
  /** Blocks per getLogs call (our RPC caps eth_getLogs at 200). */
  chunk?: bigint;
  confirmations?: bigint;
  /** Chunks per business per tick; a backfill catches up over several ticks. */
  maxChunksPerTick?: number;
  /** Names for shared addresses (the notSlack relayer, the funder). */
  names?: Record<string, string>;
}

const cursorKey = (gov: string) => `ledger:${gov.toLowerCase()}`;

export function createLedger(deps: LedgerDeps) {
  const chunk = deps.chunk ?? 200n;
  const confirmations = deps.confirmations ?? 2n;
  const maxChunks = deps.maxChunksPerTick ?? 25;
  const blockTime = new Map<bigint, Date>();

  /** The first block where 0xGov has code (binary search; ~25 calls, once per business). */
  async function creationBlock(gov: Address, head: bigint): Promise<bigint> {
    let lo = 0n,
      hi = head;
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      const code = await deps.client.getCode({ address: gov, blockNumber: mid });
      if (code && code !== "0x") hi = mid;
      else lo = mid + 1n;
    }
    return lo;
  }

  async function timeOf(block: bigint) {
    let t = blockTime.get(block);
    if (!t) {
      t = new Date(Number((await deps.client.getBlock({ blockNumber: block })).timestamp) * 1000);
      if (blockTime.size > 5000) blockTime.clear();
      blockTime.set(block, t);
    }
    return t;
  }

  /** Label, link and store one tx. Exported for the services' own sends (they call it after the receipt). */
  async function record(business: db.Business, hash: Hex, logs: Log[] = [], names?: Record<string, string>) {
    if (await db.chainTxExists(deps.sql, business.id, hash)) return;
    const [tx, receipt] = await Promise.all([deps.client.getTransaction({ hash }), deps.client.getTransactionReceipt({ hash })]);
    const gov = business.gov_account as Address;
    const govLogs = (logs.length ? logs : (receipt.logs as Log[])).filter((l) => l.address.toLowerCase() === gov.toLowerCase());

    // link: a Bloxchain record this tx created or finished, else the broadcast hash the Relayer stored
    let req: db.RequestRow | undefined;
    for (const o of readInnerOutcomes(govLogs as any, { address: gov })) {
      req = await db.requestByTxId(deps.sql, business.id, o.txId);
      if (req) break;
    }
    // a request tx only creates its record (PENDING): no outcome yet, so read the txId it created
    if (!req) {
      let created: bigint | undefined;
      try {
        created = txIdFromReceipt(receipt as any, { address: gov });
      } catch {
        created = undefined; // a batch touching several records
      }
      if (created !== undefined) req = await db.requestByTxId(deps.sql, business.id, created);
    }
    req ??= await db.requestBySubmittedTx(deps.sql, hash);

    const book = { ...(deps.names ?? {}), ...(names ?? (await db.addressBook(deps.sql, business.id))) };
    const l = labelTx(tx as any, { gov, vault: business.vault as Address | null, names: book, fnHint: req?.fn });
    const status = receipt.status === "success" ? "success" : "reverted";
    // A tx that ran but whose Bloxchain record FAILED inside is "success" on chain; say so in the label.
    const failed = readInnerOutcomes(govLogs as any, { address: gov }).some((o) => o.statusName === "FAILED");
    await db.recordChainTx(deps.sql, {
      businessId: business.id,
      hash,
      block: receipt.blockNumber,
      at: await timeOf(receipt.blockNumber),
      from: tx.from,
      to: tx.to ?? null,
      value: tx.value,
      tag: l.tag,
      label: failed ? `${l.label} (failed inside)` : l.label,
      status,
      gasUsed: receipt.gasUsed,
      feeWei: BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice ?? 0n),
      requestId: req?.id ?? null,
      details: { ...(l.inner ? { fn: l.inner.fn, args: l.inner.args } : {}), ...(l.txId ? { txId: l.txId } : {}), ...(failed ? { innerFailed: true } : {}) },
      source: "indexer",
    });
  }

  async function indexRange(business: db.Business, from: bigint, to: bigint) {
    const gov = business.gov_account as Address;
    const vault = business.vault as Address | null;
    const [own, deposits] = await Promise.all([
      deps.client.getLogs({ address: vault ? [gov, vault] : [gov], fromBlock: from, toBlock: to }),
      vault ? deps.client.getLogs({ address: ERC20S, event: TRANSFER, args: { to: vault }, fromBlock: from, toBlock: to }) : Promise.resolve([]),
    ]);
    const byTx = new Map<Hex, Log[]>();
    for (const l of [...own, ...deposits] as Log[]) byTx.set(l.transactionHash as Hex, [...(byTx.get(l.transactionHash as Hex) ?? []), l]);
    if (!byTx.size) return 0;
    const names = await db.addressBook(deps.sql, business.id);
    for (const [hash, logs] of byTx) await record(business, hash, logs, names);
    return byTx.size;
  }

  /** Fill in receipts for txs a service wrote as pending (gas sent to team wallets). */
  async function settlePending(business: db.Business) {
    const pending = await deps.sql<{ hash: string }[]>`SELECT hash FROM chain_tx WHERE business_id = ${business.id} AND status = 'pending' LIMIT 50`;
    for (const p of pending) {
      const r = await deps.client.getTransactionReceipt({ hash: p.hash as Hex }).catch(() => undefined);
      if (!r) continue;
      await db.recordChainTx(deps.sql, {
        businessId: business.id,
        hash: p.hash,
        block: r.blockNumber,
        at: await timeOf(r.blockNumber),
        from: r.from,
        to: r.to,
        tag: "call.pending",
        label: "",
        status: r.status === "success" ? "success" : "reverted",
        gasUsed: r.gasUsed,
        feeWei: BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice ?? 0n),
        source: "indexer",
      });
    }
  }

  async function tick() {
    const head = (await deps.client.getBlockNumber()) - confirmations;
    let seen = 0;
    // Businesses someone can open in the portal (Privy owner or an email member); gate-only test businesses are skipped.
    for (const b of await db.portalBusinesses(deps.sql)) {
      const gov = b.gov_account as Address;
      const cur = await db.getCursor(deps.sql, cursorKey(gov));
      let from = cur !== undefined ? cur + 1n : await creationBlock(gov, head);
      for (let n = 0; from <= head && n < maxChunks; n++) {
        const to = from + chunk - 1n < head ? from + chunk - 1n : head;
        seen += await indexRange(b, from, to);
        await db.setCursor(deps.sql, cursorKey(gov), to);
        from = to + 1n;
      }
      await settlePending(b);
    }
    return seen;
  }

  async function run(intervalMs = 5000, signal?: AbortSignal) {
    while (!signal?.aborted) {
      try {
        await tick();
      } catch (e) {
        console.error("ledger tick failed:", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  return { tick, run, record, indexRange, creationBlock };
}
