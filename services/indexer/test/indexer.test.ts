// Replays REAL Bloxchain logs captured from the P4 live account (test/fixtures, via capture-fixture.ts):
// txId 8 = SIGNED pay COMPLETED, txId 9 = pay above fastCap FAILED (AboveFastCap).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeAbiParameters, encodeEventTopics, type Hex } from "viem";
import { NOTSLACK, POOLS, TreasuryGuardHookAbi, poolId } from "@notslack/blox";
import { readInnerOutcomes } from "@bloxchain/sdk";
import * as db from "@notslack/db";
import { fromWire } from "@notslack/shared";
import { createIndexer, type StatusUpdate } from "../src/indexer.ts";

const fx = fromWire<{ gov: Hex; logs: any[] }>(readFileSync(new URL("./fixtures/p4-live-logs.json", import.meta.url), "utf8"));
const blocks = fx.logs.map((l) => l.blockNumber as bigint);
const first = blocks.reduce((a, b) => (a < b ? a : b));
const last = blocks.reduce((a, b) => (a > b ? a : b));
const terminalTx = (txId: bigint) => fx.logs.find((l) => readInnerOutcomes([l], { address: fx.gov }).some((o) => o.txId === txId))!.transactionHash as Hex;

const fakeClient = {
  getBlockNumber: async () => last + 2n,
  getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
    assert.ok(toBlock - fromBlock < 200n, "never asks for more than 200 blocks");
    return fx.logs.filter((l) => l.blockNumber >= fromBlock && l.blockNumber <= toBlock);
  },
} as any;

const sql = db.connect(process.env.DATABASE_URL_TEST ?? "postgres://localhost/notslack_test");
let b: db.Business;
before(async () => {
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.migrate(sql);
  b = await db.upsertBusiness(sql, { slug: "live", ownerWallet: fx.gov, factory: fx.gov, gov: fx.gov, vault: fx.gov });
});
after(() => sql.end());

test("marks COMPLETED by txId and FAILED (decoded) via the relayer's broadcast hash", async () => {
  const r8 = await db.createRequest(sql, { businessId: b.id, requestKey: "0x08", fn: "pay", requester: fx.gov, token: "OpenUSD", amount: 1_000_000n });
  await db.setRequestStatus(sql, r8.id, "APPROVING", { bloxTxId: 8n });
  // r9: the DB doesn't know its txId yet; only the broadcast hash (like a one-sig op)
  const r9 = await db.createRequest(sql, { businessId: b.id, requestKey: "0x09", fn: "pay", requester: fx.gov, token: "OpenUSD", amount: 6_000_000n });
  await db.recordApproval(sql, { requestId: r9.id, signer: fx.gov, action: "SIGN_META_APPROVE", sigHash: "0xs9", submittedTx: terminalTx(9n) });

  const notified: StatusUpdate[] = [];
  const indexer = createIndexer({ sql, client: fakeClient, notify: async (u) => void notified.push(u), startBlock: () => first - 450n });
  const updates = await indexer.tick();

  assert.deepEqual(updates.map((u) => [u.txId, u.status, u.error]), [[8n, "COMPLETED", undefined], [9n, "FAILED", "AboveFastCap"]]);
  assert.equal(notified.length, 2);
  const s8 = await db.requestById(sql, r8.id), s9 = await db.requestById(sql, r9.id);
  assert.equal(s8!.status, "COMPLETED");
  assert.equal(s9!.status, "FAILED");
  assert.equal(s9!.error, "AboveFastCap");
  assert.equal(s9!.blox_tx_id, 9n, "txId learned from the chain");
  assert.equal((await db.executionsOf(sql, r9.id))[0].error, "AboveFastCap");
  assert.equal(await db.getCursor(sql, fx.gov), last);

  // idempotent: re-indexing the same range changes nothing and notifies nothing
  await sql`DELETE FROM indexer_cursor`;
  assert.deepEqual(await createIndexer({ sql, client: fakeClient, startBlock: () => first - 1n }).tick(), []);
  assert.equal((await db.executionsOf(sql, r8.id)).length, 1);
});

test("an account far behind does not starve a new one (bounded chunks per tick)", async () => {
  const head = 1_000_000n;
  const calls: string[] = [];
  const client = {
    getBlockNumber: async () => head + 2n,
    getLogs: async ({ address }: { address: Hex }) => (calls.push(address.toLowerCase()), []),
  } as any;
  const old = "0x00000000000000000000000000000000000000a1" as Hex;
  const fresh = "0x00000000000000000000000000000000000000b2" as Hex;
  await db.upsertBusiness(sql, { slug: "old", ownerWallet: old, factory: old, gov: old, vault: old });
  await db.setCursor(sql, old, head - 100_000n); // 500 chunks behind
  await db.upsertBusiness(sql, { slug: "fresh", ownerWallet: fresh, factory: fresh, gov: fresh, vault: fresh });

  const ix = createIndexer({ sql, client, maxChunksPerTick: 20, startBlock: (_g, h) => h - 5n });
  await ix.tick();
  assert.equal(calls.filter((a) => a === old).length, 20, "old account capped at 20 chunks");
  assert.equal(await db.getCursor(sql, old), head - 100_000n + 20n * 200n);
  assert.equal(await db.getCursor(sql, fresh), head, "new account reached head in the same tick");
});

test("a COMPLETED guarded swap records what the pool paid out (hook GuardedSwap in the receipt)", async () => {
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.migrate(sql);
  const biz = await db.upsertBusiness(sql, { slug: "swap", ownerWallet: fx.gov, factory: fx.gov, gov: fx.gov, vault: fx.gov });
  // Replay txId 8 as if it were a swap; the receipt carries the hook's event (and one for another vault, ignored).
  const r = await db.createRequest(sql, { businessId: biz.id, requestKey: "0x5a", fn: "swap", requester: fx.gov, token: "ETH", amount: 100_000_000_000_000n });
  await db.setRequestStatus(sql, r.id, "APPROVING", { bloxTxId: 8n });
  const guarded = (vault: Hex, amountOut: bigint) => ({
    address: NOTSLACK.TreasuryGuardHook,
    topics: encodeEventTopics({ abi: TreasuryGuardHookAbi, eventName: "GuardedSwap", args: { vault, poolId: poolId(POOLS.ETH_USDC) } }),
    data: encodeAbiParameters([{ type: "bool" }, { type: "uint256" }, { type: "uint256" }, { type: "int24" }], [false, 100_000_000_000_000n, amountOut, -202_910]),
  });
  const receipts: Hex[] = [];
  const client = {
    ...fakeClient,
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => (receipts.push(hash), { logs: [guarded("0x00000000000000000000000000000000000000c3", 1n), guarded(fx.gov, 271_234n)] }),
  };
  const updates = await createIndexer({ sql, client, startBlock: () => first - 450n }).tick();

  const u = updates.find((x) => x.requestId === r.id)!;
  assert.equal(u.status, "COMPLETED");
  assert.deepEqual(u.swap, { amountIn: 100_000_000_000_000n, amountOut: 271_234n, tickAfter: -202_910 });
  assert.equal(receipts.length, 1, "receipt read only for the swap");
  const row = await db.requestById(sql, r.id);
  assert.equal(row!.details.amountOut, "271234");
  assert.equal(row!.details.tickAfter, -202_910);
});
