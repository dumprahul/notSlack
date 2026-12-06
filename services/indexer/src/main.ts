import { createPublicClient, http } from "viem";
import { Queue } from "bullmq";
import { CHAIN } from "@notslack/blox";
import { connect } from "@notslack/db";
import { createIndexer } from "./indexer.ts";
import { createLedger } from "./ledger.ts";

const slack = new Queue("notslack-slack-updates", { connection: { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" } });
const sql = connect();
const client = createPublicClient({ chain: CHAIN, transport: http(process.env.RPC_URL) });
const indexer = createIndexer({
  sql,
  client,
  notify: async (u) => void (await slack.add(u.status, { ...u, txId: u.txId.toString() }, { jobId: `${u.requestId}.${u.status}` })),
});
// The Transactions tab: every tx of each portal business, tagged (backfills from the account's creation block).
const names: Record<string, string> = {};
if (process.env.RELAYER_ADDRESS) names[process.env.RELAYER_ADDRESS.toLowerCase()] = "notSlack relayer";
if (process.env.FUNDER_ADDRESS) names[process.env.FUNDER_ADDRESS.toLowerCase()] = "notSlack funder";
const ledger = createLedger({ sql, client, names });
console.log("indexer polling");
await Promise.all([indexer.run(), ledger.run()]);
