// One-off: capture real Bloxchain logs from the P4 live account (txId 8 COMPLETED pay, txId 9 FAILED AboveFastCap).
import { writeFileSync } from "node:fs";
import { createPublicClient, http } from "viem";
import { readInnerOutcomes } from "@bloxchain/sdk";
import { CHAIN } from "@notslack/blox";
import { toWire } from "@notslack/shared";
const GOV = "0x527b583a5028e6E8F3fd1b6d38c615421dcfdF1e";
const c = createPublicClient({ chain: CHAIN, transport: http(process.env.RPC_URL) });
const head = await c.getBlockNumber();
const logs = [];
for (let from = 67779300n; from <= 67781300n; from += 200n) logs.push(...(await c.getLogs({ address: GOV, fromBlock: from, toBlock: from + 199n > head ? head : from + 199n })));
const keep = logs.filter((l) => readInnerOutcomes([l] as any, { address: GOV }).some((o) => o.txId === 8n || o.txId === 9n) || [8n, 9n].includes(BigInt(l.topics[1] ?? "0x0")));
const hashes = new Set(keep.map((l) => l.transactionHash));
const out = logs.filter((l) => hashes.has(l.transactionHash)).map(({ address, topics, data, blockNumber, transactionHash, logIndex }) => ({ address, topics, data, blockNumber, transactionHash, logIndex }));
console.log(out.length, "logs in", hashes.size, "txs", readInnerOutcomes(out as any, { address: GOV }).map((o) => `${o.txId}:${o.statusName}`));
writeFileSync(new URL("./fixtures/p4-live-logs.json", import.meta.url), toWire({ gov: GOV, logs: out }));
