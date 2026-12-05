// P5 exit gate (build-plan): a scripted `pay` goes Orchestrator stub → Signer → Relayer → chain → Indexer
// marks COMPLETED, and a forced cap breach is marked FAILED with the vault reason.
//
// Runs the real Signer (HTTP + HMAC), Relayer (BullMQ on Redis) and Indexer (polling Base Sepolia) in one
// process against the P4 live account (packages/blox/test/live/out/state.json) and the dev database.
//   needs: Postgres (DATABASE_URL, default notslack_dev), Redis, packages/blox/.env from the P4 live test
import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { createPublicClient, createWalletClient, http, keccak256, toBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN, NOTSLACK, TOKENS, requestId, type Wallet } from "@notslack/blox";
import * as db from "@notslack/db";
import { sleep } from "@notslack/shared";
import { LocalEnvBackend, RoutingBackend, PrivyBackend, createSigner, createSignerServer } from "@notslack/signer";
import { createRelayer, relayQueue, relayWorker } from "@notslack/relayer";
import { createIndexer, type StatusUpdate } from "@notslack/indexer";

const ENV = config({ path: new URL("../../packages/blox/.env", import.meta.url).pathname, processEnv: {} }).parsed ?? {};
const need = (k: string) => (ENV[k] as Hex) ?? (() => { throw new Error(`${k} missing in packages/blox/.env (run the P4 live test first)`); })();
const live = JSON.parse(readFileSync(new URL("../../packages/blox/test/live/out/state.json", import.meta.url), "utf8"));
const gov = live.gov as Address, vault = live.predictedVault as Address;

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);

const rpc = http(ENV.RPC_URL);
const client = createPublicClient({ chain: CHAIN, transport: rpc });
const wallet = (pk: Hex) => createWalletClient({ account: privateKeyToAccount(pk), chain: CHAIN, transport: rpc }) as Wallet;
const addr = (k: string) => privateKeyToAccount(need(k)).address;

// ---------------------------------------------------------------- DB: the business as onboarding left it
const sql = db.connect();
await db.migrate(sql);
const business = await db.upsertBusiness(sql, { slug: "p4-live", ownerWallet: live.owner, factory: NOTSLACK.BusinessFactory, gov, vault });
const people = [
  { slack: "U_SARAH", name: "Sarah", ref: "REQUESTER", roles: ["REQUESTER", "VETOER"] },
  { slack: "U_PRIYA", name: "Priya", ref: "APPROVER", roles: ["FAST_APPROVER", "VETOER"] },
  { slack: "U_DEV", name: "Dev", ref: "VETOER", roles: ["VETOER"] },
  { slack: "U_MEERA", name: "Meera", ref: "GUARDIAN", roles: ["GUARDIAN"] },
];
for (const p of people)
  await db.upsertMember(sql, { businessId: business.id, slackUserId: p.slack, displayName: p.name, signerRef: `local:${p.ref}`, address: addr(`LIVE_${p.ref}_PK`), roles: p.roles });
await db.upsertAgent(sql, { businessId: business.id, name: "Invoice Bot", signerRef: "local:AGENT", address: addr("LIVE_AGENT_PK"), roles: ["AI_AGENT"] });
const supplier = addr("LIVE_SUPPLIER_PK");

// ---------------------------------------------------------------- services
const secret = randomBytes(32).toString("hex");
const keys = Object.fromEntries(people.map((p) => [`SIGNER_KEY_${p.ref}`, need(`LIVE_${p.ref}_PK`)]).concat([["SIGNER_KEY_AGENT", need("LIVE_AGENT_PK")]]));
const signer = createSigner({ sql, client, backend: new RoutingBackend({ local: new LocalEnvBackend(keys), privy: new PrivyBackend() }), rpcUrl: ENV.RPC_URL });
const server = createSignerServer(signer, secret).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const signerUrl = `http://127.0.0.1:${(server.address() as any).port}`;
log(`signer on ${signerUrl}`);

const redis = { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" };
const relayer = createRelayer({ sql, client, broadcaster: wallet(need("BROADCASTER_PK")), funder: wallet(need("FUNDER_PK")), signerUrl, signerSecret: secret });
const worker = relayWorker(relayer, redis);
const { queue, enqueue } = relayQueue(redis);
log("relayer worker on Redis");

const updates: StatusUpdate[] = [];
const indexer = createIndexer({ sql, client, notify: async (u) => void updates.push(u), startBlock: (_g, head) => head - 5n });
const stop = new AbortController();
const indexing = indexer.run(2000, stop.signal);
log("indexer polling");

// ---------------------------------------------------------------- orchestrator stub
async function waitFor(id: string, want: db.RequestStatus[], timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await db.requestById(sql, id);
    if (r && want.includes(r.status)) return r;
    if (r?.status === "ERROR") throw new Error(`request ${id} ERROR: ${r.error}`);
    if (Date.now() > until) throw new Error(`request ${id} stuck in ${r?.status}`);
    await sleep(1000);
  }
}
async function pay(amount: bigint, label: string) {
  const now = (await client.getBlock()).timestamp;
  const key = requestId(`p5-${randomUUID()}`);
  const ref = keccak256(toBytes(`INV-${label}`));
  const req = await db.createRequest(sql, { businessId: business.id, requestKey: key, fn: "pay", requester: addr("LIVE_REQUESTER_PK"), token: "OpenUSD", amount, supplier, ref: `INV-${label}` });
  await db.audit(sql, { businessId: business.id, actor: "Sarah", action: "pay.requested", source: "orchestrator-stub", payload: { requestId: req.id, amount } });
  const args = { requestKey: key, token: TOKENS.OpenUSD.toLowerCase(), to: supplier.toLowerCase(), amount, ref, deadline: now + 3600n };
  await enqueue({ requestId: req.id, intent: { kind: "request", gov, signer: "local:REQUESTER", fn: "pay", args } });
  const pending = await waitFor(req.id, ["PENDING"]);
  log(`  ${label}: Sarah's request on-chain → PENDING txId ${pending.blox_tx_id}`);
  await enqueue({ requestId: req.id, intent: { kind: "approve", gov, signer: "local:APPROVER", txId: pending.blox_tx_id! } });
  const done = await waitFor(req.id, ["COMPLETED", "FAILED", "CANCELLED"]);
  log(`  ${label}: Priya approved → Indexer marked ${done.status}${done.error ? ` (${done.error})` : ""}`);
  return done;
}

let ok = false;
try {
  log("pay 1 OpenUSD (within fastCap 5)");
  const a = await pay(1_000_000n, "p5-ok");
  log("pay 6 OpenUSD (above fastCap 5) → must FAIL with the vault reason");
  const b = await pay(6_000_000n, "p5-cap");
  ok = a.status === "COMPLETED" && b.status === "FAILED" && b.error === "AboveFastCap" && updates.length >= 2;
  console.log("\naudit trail (newest first):");
  for (const e of (await db.auditTrail(sql, business.id, 14)).reverse()) console.log(`  ${e.at.toISOString().slice(11, 19)} ${e.source.padEnd(17)} ${e.action}`);
} finally {
  stop.abort();
  await worker.close();
  await queue.close();
  server.closeAllConnections();
  server.close();
  await indexing.catch(() => {});
  await sql.end();
}
log(ok ? "✅ P5 exit gate passed" : "❌ P5 exit gate failed");
process.exit(ok ? 0 : 1);
