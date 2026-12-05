// Time-lock gate: a business picks its own time lock at onboarding, and the owner changes it later with one
// passkey signature, end-to-end on Base Sepolia.
//   1. onboard with a 2-day lock → readBack checks "time lock 2 days"
//   2. a payLarge gets releaseAt = +2 days and a deadline of lock + 48h (the old fixed 72h would not cover it)
//   3. refusals before signing: < 1 day, > 90 days, no change, not the owner, a signature that isn't the owner's
//   4. owner lengthens to 3 days → Relayer broadcasts → Indexer COMPLETED → chain reads 3 days; the pending
//      payLarge keeps its release time (a change only affects new requests)
//   5. owner shortens to 1 day → flagged `timelock.shorten.signed` for the Slack alert
//
//   needs: Postgres, Redis, packages/blox/.env. TL_INDEX picks the owner account index (default 4).
import { config } from "dotenv";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createPublicClient, createWalletClient, http, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { BloxReader, CHAIN, NOTSLACK, OpenUSDAbi, TOKENS, defaultPolicy, formatReport, localSigner, onboardBusiness, type Org, type Wallet } from "@notslack/blox";
import * as db from "@notslack/db";
import { sleep } from "@notslack/shared";
import { LocalEnvBackend, PrivyBackend, RoutingBackend, createSigner, createSignerServer } from "@notslack/signer";
import { createRelayer, relayQueue, relayWorker } from "@notslack/relayer";
import { createIndexer } from "@notslack/indexer";
import { Rejected, createOrchestrator, type Actor } from "@notslack/orchestrator";

const ENV = config({ path: new URL("../../packages/blox/.env", import.meta.url).pathname, processEnv: {}, quiet: true }).parsed ?? {};
const need = (k: string) => (ENV[k] as Hex) ?? (() => { throw new Error(`${k} missing in packages/blox/.env`); })();
const INDEX = BigInt(process.env.TL_INDEX ?? "4");
const SLUG = `timelock-${INDEX}`;
const OUT = new URL("./out/", import.meta.url), STATE = new URL(`./out/${SLUG}.json`, import.meta.url);
const state: Record<string, any> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = (s: Record<string, unknown>) => {
  Object.assign(state, s);
  if (!existsSync(OUT)) mkdirSync(OUT);
  writeFileSync(STATE, JSON.stringify(state, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
};
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const DAY = 86_400n;

const rpc = http(ENV.RPC_URL);
const client = createPublicClient({ chain: CHAIN, transport: rpc });
const wallet = (pk: Hex) => createWalletClient({ account: privateKeyToAccount(pk), chain: CHAIN, transport: rpc }) as Wallet;
const addr = (k: string) => privateKeyToAccount(need(k)).address;
const funder = wallet(need("FUNDER_PK")), broadcaster = wallet(need("BROADCASTER_PK")), owner = wallet(need("LIVE_OWNER_PK"));
const supplier = addr("LIVE_SUPPLIER_PK");
async function fund(to: Address, eth: string) {
  if ((await client.getBalance({ address: to })) >= parseEther(eth) / 2n) return;
  await client.waitForTransactionReceipt({ hash: await funder.sendTransaction({ to, value: parseEther(eth) }) });
}

// ---------------------------------------------------------------- 1. onboard with a 2-day lock
const org: Org = {
  owner: owner.account.address,
  broadcasters: [broadcaster.account.address],
  recovery: addr("LIVE_GUARDIAN_PK"),
  requesters: [addr("LIVE_REQUESTER_PK")],
  fastApprovers: [addr("LIVE_APPROVER_PK")],
  agents: [addr("LIVE_AGENT_PK")],
  vetoers: [addr("LIVE_REQUESTER_PK"), addr("LIVE_VETOER_PK"), addr("LIVE_APPROVER_PK")],
  guardians: [addr("LIVE_GUARDIAN_PK")],
};
await fund(broadcaster.account.address, "0.02");
await fund(owner.account.address, "0.002");
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = async (name: string, fn: () => Promise<string>) => {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    log(`✔ ${name} · ${detail}`);
  } catch (e) {
    results.push({ name, ok: false, detail: (e as Error).message });
    log(`✘ ${name} · ${(e as Error).message}`);
  }
};

const onboarded = await onboardBusiness({
  client, ownerWallet: owner, ownerSigner: localSigner(need("LIVE_OWNER_PK")), broadcaster, org, slug: SLUG, index: INDEX,
  timeLockSec: 2n * DAY,
  setup: { suppliers: [supplier], policies: { USDC: defaultPolicy("USDC", 0.01), OpenUSD: defaultPolicy("OpenUSD", 0.01), ETH: defaultPolicy("ETH", 0.01) } },
  state, save: (s) => save({ ...s }), log,
});
const { gov, vault } = onboarded;
const lockCheck = onboarded.report.checks.find((c) => c.name.startsWith("time lock"))!;
await check("1 onboard with a 2-day lock", async () => {
  if (!onboarded.report.ok) throw new Error(formatReport(onboarded.report));
  return `readBack ${onboarded.report.checks.length} checks ok · "${lockCheck.name}" = ${lockCheck.detail}`;
});
const reader = new BloxReader(client, gov, org.owner);
const ousd = (a: Address) => client.readContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
if ((await ousd(vault)) < 10_000_000n)
  await client.waitForTransactionReceipt({ hash: await funder.writeContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "mint", args: [vault, 20_000_000n] }) });

// ---------------------------------------------------------------- services
const sql = db.connect();
await db.migrate(sql);
const business = await db.upsertBusiness(sql, { slug: SLUG, ownerWallet: org.owner, factory: NOTSLACK.BusinessFactory, gov, vault, slackTeamId: `T_${SLUG.toUpperCase().replace(/-/g, "_")}` });
await db.upsertMember(sql, { businessId: business.id, slackUserId: "U_SARAH", displayName: "Sarah", signerRef: "local:REQUESTER", address: addr("LIVE_REQUESTER_PK"), roles: ["REQUESTER", "VETOER"] });
await db.upsertSupplier(sql, { businessId: business.id, name: "CloudHost", address: supplier });
const signerSecret = randomBytes(32).toString("hex");
const signerServer = createSignerServer(createSigner({ sql, client, backend: new RoutingBackend({ local: new LocalEnvBackend({ SIGNER_KEY_REQUESTER: need("LIVE_REQUESTER_PK") }), privy: new PrivyBackend() }), rpcUrl: ENV.RPC_URL }), signerSecret);
signerServer.listen(0, "127.0.0.1");
await new Promise((r) => signerServer.once("listening", r));
const redis = { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" };
const worker = relayWorker(createRelayer({ sql, client, broadcaster, funder, signerUrl: `http://127.0.0.1:${(signerServer.address() as AddressInfo).port}`, signerSecret }), redis);
const { queue, enqueue } = relayQueue(redis);
const stop = new AbortController();
const indexing = createIndexer({ sql, client, startBlock: (_g, head) => head - 5n }).run(2000, stop.signal);
const o = createOrchestrator({ sql, client, enqueue });
const OWNER: Actor = { kind: "owner", businessId: business.id };
const SARAH: Actor = { kind: "slack", teamId: business.slack_team_id!, userId: "U_SARAH" };

async function waitFor(id: string, want: db.RequestStatus[], timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await db.requestById(sql, id);
    if (r && want.includes(r.status)) return r;
    if (r?.status === "ERROR") throw new Error(`ERROR: ${r.error}`);
    if (Date.now() > until) throw new Error(`stuck in ${r?.status}`);
    await sleep(1000);
  }
}
const refusedWith = async (code: string, p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof Rejected && e.code === code) return `refused: ${code} (${e.message})`;
    throw new Error(`expected ${code}, got ${(e as Error).message}`);
  }
  throw new Error(`expected ${code}, but it was accepted`);
};
/** The portal's passkey tap: sign the raw digest. */
const ownerSigns = (digest: Hex) => localSigner(need("LIVE_OWNER_PK")).signDigest(digest);

let ok = false;
try {
  // ---------------------------------------------------------------- 2. payLarge follows the lock
  let bigId = "";
  await check("2 payLarge release + deadline follow the 2-day lock", async () => {
    const now = Date.now();
    const a = await o.requestPayment(SARAH, { to: "CloudHost", token: "OpenUSD", amount: "6", ref: `TL-BIG-${Date.now()}` });
    if (!a.next.includes("veto window of 2 days")) throw new Error(`message: ${a.next}`);
    const p = await waitFor(a.request.id, ["PENDING"]);
    bigId = p.id;
    const release = (p.release_at!.getTime() - now) / 3_600_000, deadline = (p.deadline!.getTime() - now) / 3_600_000;
    if (release < 47.5 || release > 48.5) throw new Error(`release in ${release.toFixed(2)}h`);
    if (deadline < 95.5 || deadline > 96.5) throw new Error(`deadline in ${deadline.toFixed(2)}h`);
    save({ bigRequest: { id: p.id, txId: p.blox_tx_id, releaseAt: p.release_at } });
    return `release in ${release.toFixed(1)}h, deadline in ${deadline.toFixed(1)}h · "${a.next}"`;
  });

  // ---------------------------------------------------------------- 3. refusals before anything is signed
  await check("3 below 1 day refused", () => refusedWith("BadTimeLock", o.timeLockChange(OWNER, 12n * 3_600n)));
  await check("3 above 90 days refused", () => refusedWith("BadTimeLock", o.timeLockChange(OWNER, 91n * DAY)));
  await check("3 same value refused", () => refusedWith("NoChange", o.timeLockChange(OWNER, 2n * DAY)));
  await check("3 staff can't change it", () => refusedWith("MissingRole", o.timeLockChange(SARAH, 3n * DAY)));

  // ---------------------------------------------------------------- 4. lengthen to 3 days
  await check("4 owner lengthens to 3 days (one passkey signature)", async () => {
    const prep = await o.timeLockChange(OWNER, 3n * DAY, "quarter-end: more time to veto");
    const wrong = await localSigner(need("LIVE_REQUESTER_PK")).signDigest(prep.digest);
    await refusedWith("BadSignature", o.timeLockSubmit(OWNER, prep.request.id, wrong));
    await o.timeLockSubmit(OWNER, prep.request.id, await ownerSigns(prep.digest));
    const done = await waitFor(prep.request.id, ["COMPLETED", "FAILED"]);
    if (done.status !== "COMPLETED") throw new Error(`${done.status} ${done.error}`);
    const onChain = await reader.timeLockSec();
    if (onChain !== 3n * DAY) throw new Error(`chain reads ${onChain}`);
    return `wrong signer refused; Indexer COMPLETED txId ${done.blox_tx_id}; chain reads ${onChain}s`;
  });
  await check("4 the pending payLarge keeps its 2-day release", async () => {
    const r = await db.requestById(sql, bigId);
    const rec = await reader.transaction(r!.blox_tx_id!);
    const releaseAt = new Date(Number(rec.releaseTime) * 1000).toISOString();
    if (releaseAt !== r!.release_at!.toISOString()) throw new Error(`release moved to ${releaseAt}`);
    return `still ${releaseAt}`;
  });
  await check("4 overview shows the new lock", async () => {
    const v = await o.overview(OWNER);
    if (v.timeLock.text !== "3 days") throw new Error(v.timeLock.text);
    return v.timeLock.text;
  });

  // ---------------------------------------------------------------- 5. shorten to 1 day → alert
  await check("5 owner shortens to 1 day → flagged for the Slack alert", async () => {
    const prep = await o.timeLockChange(OWNER, DAY);
    if (!prep.next.includes("everyone is alerted")) throw new Error(prep.next);
    await o.timeLockSubmit(OWNER, prep.request.id, await ownerSigns(prep.digest));
    const done = await waitFor(prep.request.id, ["COMPLETED", "FAILED"]);
    if (done.status !== "COMPLETED") throw new Error(`${done.status} ${done.error}`);
    const alert = (await db.auditTrail(sql, business.id, 20)).find((e) => e.action === "timelock.shorten.signed");
    if (!alert) throw new Error("no timelock.shorten.signed audit event");
    return `COMPLETED; chain reads ${await reader.timeLockSec()}s; audit ${alert.action} ${JSON.stringify(alert.payload)}`;
  });
  ok = results.every((r) => r.ok);
} finally {
  stop.abort();
  await worker.close();
  await queue.close();
  signerServer.closeAllConnections();
  signerServer.close();
  await indexing.catch(() => {});
  await sql.end();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
log(ok ? "✅ time-lock gate passed" : "❌ time-lock gate failed");
process.exit(ok ? 0 : 1);
