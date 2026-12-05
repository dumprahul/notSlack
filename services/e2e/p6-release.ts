// P6 part two, after the 24h window: the owner releases what the gate left PENDING (payLarge, setSwapParams,
// unpause) through the Orchestrator's releaseTx, and the Indexer marks each COMPLETED.
//   P6_INDEX=3 npm run release:p6        (same index as the gate run; earliest time is printed if too early)
import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN } from "@notslack/blox";
import * as db from "@notslack/db";
import { sleep } from "@notslack/shared";
import { createIndexer } from "@notslack/indexer";
import { createOrchestrator, Rejected } from "@notslack/orchestrator";

const ENV = config({ path: new URL("../../packages/blox/.env", import.meta.url).pathname, processEnv: {}, quiet: true }).parsed ?? {};
const INDEX = BigInt(process.env.P6_INDEX ?? "1");
const SLUG = INDEX === 1n ? "p6-live" : `p6-live-${INDEX}`;
const state = JSON.parse(readFileSync(new URL(`./out/${SLUG}.json`, import.meta.url), "utf8"));
const items = (state.releaseLater ?? []) as { requestId: string; fn: string; releaseAt: string }[];

const rpc = http(ENV.RPC_URL);
const client = createPublicClient({ chain: CHAIN, transport: rpc });
const owner = createWalletClient({ account: privateKeyToAccount(ENV.LIVE_OWNER_PK as Hex), chain: CHAIN, transport: rpc });
const sql = db.connect();
const business = (await db.businessByGov(sql, state.gov))!;
const o = createOrchestrator({ sql, client, enqueue: async () => {} });
const stop = new AbortController();
const indexing = createIndexer({ sql, client }).run(2000, stop.signal);

// unpause first: payLarge can't execute while the vault is paused
const order = ["unpause", "setSwapParams", "payLarge"];
let ok = true;
try {
  for (const it of [...items].sort((a, b) => order.indexOf(a.fn) - order.indexOf(b.fn))) {
    const r = await db.requestById(sql, it.requestId);
    if (r?.status !== "PENDING") {
      console.log(`${it.fn.padEnd(14)} already ${r?.status}`);
      ok &&= r?.status === "COMPLETED";
      continue;
    }
    try {
      const tx = await o.releaseTx({ kind: "owner", businessId: business.id }, it.requestId);
      await client.waitForTransactionReceipt({ hash: await owner.sendTransaction({ to: tx.to, data: tx.data, gas: tx.gas }) });
      let done = r;
      for (let i = 0; i < 60 && done.status === "PENDING"; i++, await sleep(2000)) done = (await db.requestById(sql, it.requestId))!;
      console.log(`${it.fn.padEnd(14)} released → ${done.status}${done.error ? ` (${done.error})` : ""}`);
      ok &&= done.status === "COMPLETED";
    } catch (e) {
      ok = false;
      console.log(`${it.fn.padEnd(14)} ${e instanceof Rejected ? `${e.code}: ${e.message}` : (e as Error).message}`);
    }
  }
} finally {
  stop.abort();
  await indexing.catch(() => {});
  await sql.end();
}
console.log(ok ? "✅ P6 releases done" : "❌ not all released");
process.exit(ok ? 0 : 1);
