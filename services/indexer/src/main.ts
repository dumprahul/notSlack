import { createPublicClient, http } from "viem";
import { Queue } from "bullmq";
import { CHAIN } from "@notslack/blox";
import { connect } from "@notslack/db";
import { createIndexer } from "./indexer.ts";

const slack = new Queue("notslack-slack-updates", { connection: { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" } });
const indexer = createIndexer({
  sql: connect(),
  client: createPublicClient({ chain: CHAIN, transport: http(process.env.RPC_URL) }),
  notify: async (u) => void (await slack.add(u.status, { ...u, txId: u.txId.toString() }, { jobId: `${u.requestId}.${u.status}` })),
});
console.log("indexer polling");
await indexer.run();
