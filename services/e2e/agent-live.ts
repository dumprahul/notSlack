// Live agent test against the RUNNING dev stack (npm run dev:stack): the Orchestrator on :7400, the Relayer,
// Signer, Indexer and the Transactions ledger all process these calls in real time, on Base Sepolia.
//
// It drives a dedicated test business "agent-live" (owner = LIVE_OWNER_PK, account index AGENT_INDEX, default 14)
// with testnet-sized limits (OpenUSD ×0.01: fastCap 5 · daily 50 · agentCap 2 · agent daily 10 · autoCap 1 ·
// auto daily 3) and calls the API exactly as an AI agent (Bearer API key) and staff (signed Slack actor) would:
//
//   small      agent auto-pay 0.5 · agent pay 1.5 + approval · staff pay 4 + approval
//   large      staff pay 20 (> fastCap): time-locked 24h → Risk Agent vetoes; pay 8 left pending for release
//   very large pay 60 (> daily limit) · 500 (> balance) · agent 3 (> agentCap) · auto 1.5 (> autoCap)
//   guards     duplicate invoice · agent with a raw address · unknown supplier · staff to a non-supplier
//
// Then it reads back balances, request statuses and the business's Transactions ledger, and writes
// out/agent-live-report.json. VIEWER_EMAIL (optional) adds that email as a read-only member so the business
// shows up in that person's portal (switcher → agent-live → Transactions) while the test runs.
//
//   needs: the dev stack running; packages/blox/.env (P4 live keys); main/.env.local (written by the dev stack).
import { config } from "dotenv";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createPublicClient, createWalletClient, erc20Abi, formatUnits, http, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN, NOTSLACK, OpenUSDAbi, TOKENS, defaultPolicy, formatReport, localSigner, onboardBusiness, type OnboardState, type Org, type Wallet } from "@notslack/blox";
import * as db from "@notslack/db";
import { AUTH_HEADER, fromWire, signBody, sleep, toWire } from "@notslack/shared";

const ROOT = new URL("../../", import.meta.url).pathname;
const ENV = config({ path: `${ROOT}packages/blox/.env`, processEnv: {}, quiet: true }).parsed ?? {};
const LOCAL = config({ path: `${ROOT}main/.env.local`, processEnv: {}, quiet: true }).parsed ?? {};
const PORTAL = config({ path: `${ROOT}main/.env`, processEnv: {}, quiet: true }).parsed ?? {};
const need = (k: string, v = ENV[k]) => (v as Hex) ?? (() => { throw new Error(`${k} missing`); })();
const ORCH = LOCAL.ORCHESTRATOR_URL ?? "http://127.0.0.1:7400";
const ORCH_SECRET = need("ORCHESTRATOR_SHARED_SECRET (main/.env.local: start the dev stack)", LOCAL.ORCHESTRATOR_SHARED_SECRET);

const INDEX = BigInt(process.env.AGENT_INDEX ?? "14");
const SLUG = "agent-live", TEAM = "T_AGENT_LIVE";
const OUT = new URL("./out/", import.meta.url), STATE = new URL(`./out/${SLUG}-${INDEX}.json`, import.meta.url);
const state: OnboardState & Record<string, unknown> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = (s: Record<string, unknown>) => {
  Object.assign(state, s);
  if (!existsSync(OUT)) mkdirSync(OUT);
  writeFileSync(STATE, JSON.stringify(state, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
};

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const rpc = http(ENV.RPC_URL);
const client = createPublicClient({ chain: CHAIN, transport: rpc });
const wallet = (pk: Hex) => createWalletClient({ account: privateKeyToAccount(pk), chain: CHAIN, transport: rpc }) as Wallet;
const addr = (k: string) => privateKeyToAccount(need(k)).address;
const funder = wallet(need("FUNDER_PK")), broadcaster = wallet(need("BROADCASTER_PK")), owner = wallet(need("LIVE_OWNER_PK"));
// same local-key principals the running Signer holds (dev-stack passes LIVE_*_PK as SIGNER_KEY_*)
const who = Object.fromEntries(["REQUESTER", "APPROVER", "VETOER", "GUARDIAN", "AGENT", "RISK"].map((r) => [r, { ref: `local:${r}`, address: addr(`LIVE_${r}_PK`) }])) as Record<string, { ref: string; address: Address }>;
const CLOUDHOST = addr("LIVE_SUPPLIER_PK"), ACME = "0x000000000000000000000000000000000000ac3e" as Address;

async function fund(to: Address, eth: string) {
  if ((await client.getBalance({ address: to })) >= parseEther(eth) / 2n) return;
  await client.waitForTransactionReceipt({ hash: await funder.sendTransaction({ to, value: parseEther(eth) }) });
  log(`  funded ${to} with ${eth} ETH`);
}

// ---------------------------------------------------------------- the test business (resumable)
const org: Org = {
  owner: owner.account.address,
  broadcasters: [broadcaster.account.address],
  recovery: who.GUARDIAN.address,
  requesters: [who.REQUESTER.address],
  fastApprovers: [who.APPROVER.address],
  agents: [who.AGENT.address],
  vetoers: [who.REQUESTER.address, who.VETOER.address, who.APPROVER.address, who.RISK.address],
  guardians: [who.GUARDIAN.address, who.RISK.address],
};
log(`setting up ${SLUG} (index ${INDEX}) on Base Sepolia…`);
await fund(broadcaster.account.address, "0.02");
await fund(owner.account.address, "0.002");
await fund(who.REQUESTER.address, "0.001");
const onboarded = await onboardBusiness({
  client,
  ownerWallet: owner,
  ownerSigner: localSigner(need("LIVE_OWNER_PK")),
  broadcaster,
  org,
  slug: SLUG,
  index: INDEX,
  setup: {
    suppliers: [CLOUDHOST, ACME],
    policies: { USDC: defaultPolicy("USDC", 0.01), OpenUSD: defaultPolicy("OpenUSD", 0.01), ETH: defaultPolicy("ETH", 0.01) },
    autoPayEnabled: true,
    autoPay: [{ supplier: CLOUDHOST, token: "OpenUSD", monthlyCap: 2_000_000n }],
  },
  state,
  save: (s) => save({ ...s }),
  log,
});
if (!onboarded.report.ok) {
  console.log(formatReport(onboarded.report));
  throw new Error(`${SLUG} read-back failed`);
}
const { gov, vault } = onboarded;
log(`${SLUG} · 0xGov ${gov} · vault ${vault} · read-back ${onboarded.report.checks.length} checks ok`);

const ousd = (a: Address) => client.readContract({ address: TOKENS.OpenUSD, abi: erc20Abi, functionName: "balanceOf", args: [a] });
if ((await ousd(vault)) < 100_000_000n)
  await client.waitForTransactionReceipt({ hash: await funder.writeContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "mint", args: [vault, 100_000_000n] }) });

// ---------------------------------------------------------------- DB (shared with the running stack)
const sql = db.connect(process.env.DATABASE_URL ?? PORTAL.DATABASE_URL);
const business = await db.upsertBusiness(sql, { slug: SLUG, ownerWallet: org.owner, factory: NOTSLACK.BusinessFactory, gov, vault, slackTeamId: TEAM });
await sql`UPDATE business SET name = 'Agent Live (test)' WHERE id = ${business.id}`;
for (const p of [
  { slack: "U_SARAH", name: "Sarah", ref: "REQUESTER", roles: ["REQUESTER", "VETOER"] },
  { slack: "U_PRIYA", name: "Priya", ref: "APPROVER", roles: ["FAST_APPROVER", "VETOER"] },
  { slack: "U_DEV", name: "Dev", ref: "VETOER", roles: ["VETOER"] },
  { slack: "U_MEERA", name: "Meera", ref: "GUARDIAN", roles: ["GUARDIAN"] },
])
  await db.upsertMember(sql, { businessId: business.id, slackUserId: p.slack, displayName: p.name, signerRef: who[p.ref].ref, address: who[p.ref].address, roles: p.roles });
if (process.env.VIEWER_EMAIL) {
  // read-only: no roles, never signs
  await db.upsertMember(sql, { businessId: business.id, slackUserId: "U_VIEWER", displayName: "Viewer", signerRef: "viewer:none", address: "0x0000000000000000000000000000000000000001", roles: [] });
  await sql`UPDATE member SET email = ${process.env.VIEWER_EMAIL.toLowerCase()} WHERE business_id = ${business.id} AND slack_user_id = 'U_VIEWER'`;
}
const agentKey = `nsk_${randomBytes(24).toString("hex")}`, riskKey = `nsk_${randomBytes(24).toString("hex")}`; // fresh each run, hash stored
await db.upsertAgent(sql, { businessId: business.id, name: "Invoice Bot", signerRef: who.AGENT.ref, address: who.AGENT.address, roles: ["AI_AGENT"], apiKeyHash: db.hashApiKey(agentKey) });
await db.upsertAgent(sql, { businessId: business.id, name: "Risk Agent", signerRef: who.RISK.ref, address: who.RISK.address, roles: ["VETOER", "GUARDIAN"], apiKeyHash: db.hashApiKey(riskKey) });
await db.upsertSupplier(sql, { businessId: business.id, name: "CloudHost", address: CLOUDHOST, autoPay: true });
await db.upsertSupplier(sql, { businessId: business.id, name: "Acme Design", address: ACME, autoPay: false });

// ---------------------------------------------------------------- callers: exactly as an agent / Slack would call the live Orchestrator
type Res = { status: number; body: any };
async function call(action: string, actor: string, input: Record<string, unknown> = {}): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: string;
  if (actor === "agent" || actor === "risk") {
    headers.authorization = `Bearer ${actor === "risk" ? riskKey : agentKey}`;
    body = toWire(input);
  } else {
    body = toWire({ actor: { kind: "slack", teamId: TEAM, userId: actor }, ...input });
    headers[AUTH_HEADER] = signBody(ORCH_SECRET, body);
  }
  const r = await fetch(`${ORCH}/v1/${action}`, { method: "POST", headers, body });
  return { status: r.status, body: fromWire(await r.text()) };
}
const SARAH = "U_SARAH", PRIYA = "U_PRIYA";
const RUN = Date.now().toString(36).toUpperCase();

async function waitFor(id: string, want: db.RequestStatus[], timeoutMs = 180_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await db.requestById(sql, id);
    if (r && want.includes(r.status)) return r;
    if (r?.status === "ERROR") throw new Error(`request ERROR: ${r.error}`);
    if (Date.now() > until) throw new Error(`stuck in ${r?.status}`);
    await sleep(1000);
  }
}

interface Result { size: string; flow: string; expect: string; ok: boolean; detail: string; requestId?: string; ms: number }
const results: Result[] = [];
async function check(size: string, flow: string, expect: string, fn: () => Promise<{ detail: string; requestId?: string }>) {
  const s = Date.now();
  try {
    const r = await fn();
    results.push({ size, flow, expect, ok: true, ms: Date.now() - s, ...r });
    log(`✔ [${size}] ${flow} · ${r.detail}`);
  } catch (e) {
    results.push({ size, flow, expect, ok: false, ms: Date.now() - s, detail: (e as Error).message });
    log(`✘ [${size}] ${flow} · ${(e as Error).message}`);
  }
}
function accepted(r: Res, fn: string) {
  if (r.status !== 200) throw new Error(`refused ${r.status} ${r.body.error}: ${r.body.reason ?? ""}`);
  if (r.body.fn !== fn) throw new Error(`routed to ${r.body.fn}, expected ${fn}`);
  return r.body.request as db.RequestRow;
}
function refused(r: Res, ...codes: string[]) {
  if (r.status !== 422 || !codes.includes(r.body.error)) throw new Error(`expected ${codes.join("/")}, got ${r.status} ${r.body.error ?? r.body.fn}: ${r.body.reason ?? r.body.next ?? ""}`);
  return { detail: `refused before chain: ${r.body.error} (${r.body.reason})` };
}
async function terminal(id: string, want: "COMPLETED" | "CANCELLED") {
  const done = await waitFor(id, ["COMPLETED", "FAILED", "CANCELLED"]);
  if (done.status !== want) throw new Error(`${done.status}${done.error ? ` (${done.error})` : ""}, expected ${want}`);
  return done;
}
const fmt = (n: bigint) => formatUnits(n, 6);

const vaultBefore = await ousd(vault), supplierBefore = await ousd(CLOUDHOST);
log(`vault ${fmt(vaultBefore)} OpenUSD · CloudHost ${fmt(supplierBefore)} OpenUSD · run ${RUN}`);

// ---------------------------------------------------------------- small
await check("small", "Agent auto-pays 0.5 OpenUSD invoice to CloudHost (no human)", "COMPLETED in one signature", async () => {
  const req = accepted(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "0.5", invoice: `INV-${RUN}-1` }), "agentAutoPay");
  const done = await terminal(req.id, "COMPLETED");
  return { detail: `agentAutoPay COMPLETED (txId ${done.blox_tx_id})`, requestId: req.id };
});
await check("small", "Agent pays 1.5 OpenUSD to CloudHost, Priya approves", "PENDING → approved → COMPLETED", async () => {
  const req = accepted(await call("requestPayment", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1.5", ref: `INV-${RUN}-2` }), "agentPay");
  const p = await waitFor(req.id, ["PENDING"]);
  accepted(await call("approve", PRIYA, { requestId: req.id }), "agentPay");
  await terminal(req.id, "COMPLETED");
  return { detail: `agentPay txId ${p.blox_tx_id} → approved → COMPLETED`, requestId: req.id };
});
await check("small", "Staff (Sarah) pays 4 OpenUSD to Acme Design, Priya approves", "PENDING → approved → COMPLETED", async () => {
  const req = accepted(await call("requestPayment", SARAH, { to: "Acme Design", token: "OpenUSD", amount: "4", ref: `INV-${RUN}-3` }), "pay");
  const p = await waitFor(req.id, ["PENDING"]);
  accepted(await call("approve", PRIYA, { requestId: req.id }), "pay");
  await terminal(req.id, "COMPLETED");
  return { detail: `pay txId ${p.blox_tx_id} → approved → COMPLETED`, requestId: req.id };
});

// ---------------------------------------------------------------- large
await check("large", "Staff pays 20 OpenUSD (> fastCap 5) → Risk Agent vetoes", "payLarge time-locked 24h, veto → CANCELLED", async () => {
  const req = accepted(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "20", ref: `INV-${RUN}-BIG-1` }), "payLarge");
  const p = await waitFor(req.id, ["PENDING"]);
  const hours = p.release_at ? (p.release_at.getTime() - Date.now()) / 3600_000 : 0;
  if (hours < 23) throw new Error(`releaseAt ${p.release_at?.toISOString()} (only ${hours.toFixed(1)}h)`);
  accepted(await call("veto", "risk", { requestId: req.id, reason: "agent-live: unusual size" }), "payLarge");
  await terminal(req.id, "CANCELLED");
  return { detail: `held until ${p.release_at!.toISOString()} (${hours.toFixed(1)}h), vetoed by Risk Agent → CANCELLED`, requestId: req.id };
});
await check("large", "Staff pays 8 OpenUSD (> fastCap) and can't be one-click approved", "payLarge PENDING for 24h; approve refused", async () => {
  const req = accepted(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "8", ref: `INV-${RUN}-BIG-2` }), "payLarge");
  const p = await waitFor(req.id, ["PENDING"]);
  const r = refused(await call("approve", PRIYA, { requestId: req.id }), "NotApprovable");
  return { detail: `held until ${p.release_at!.toISOString()}; ${r.detail}; left for the owner's release`, requestId: req.id };
});

// ---------------------------------------------------------------- very large
await check("very large", "Staff pays 60 OpenUSD (> daily limit 50)", "refused: DailyLimit", async () =>
  refused(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "60" }), "DailyLimit"));
await check("very large", "Staff pays 500 OpenUSD (> vault balance and daily limit)", "refused before chain", async () =>
  refused(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "500" }), "DailyLimit", "InsufficientBalance", "ERC20InsufficientBalance"));
await check("very large", "Agent pays 3 OpenUSD (> agentCap 2)", "refused: AboveAgentCap", async () =>
  refused(await call("requestPayment", "agent", { to: "CloudHost", token: "OpenUSD", amount: "3" }), "AboveAgentCap"));
await check("very large", "Agent auto-pays 1.5 OpenUSD (> autoCap 1)", "refused: AboveAutoCap", async () =>
  refused(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1.5", invoice: `INV-${RUN}-4` }), "AboveAutoCap"));

// ---------------------------------------------------------------- guards
await check("guard", "Same invoice auto-paid again (new idempotency key)", "refused: InvoiceAlreadyPaid", async () =>
  refused(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "0.5", invoice: `INV-${RUN}-1`, idempotencyKey: `retry-${RUN}` }), "InvoiceAlreadyPaid"));
await check("guard", "Agent pays a raw 0x address", "refused: AddressNotAllowed", async () =>
  refused(await call("requestPayment", "agent", { to: "0x000000000000000000000000000000000000dEaD", token: "OpenUSD", amount: "1" }), "AddressNotAllowed"));
await check("guard", "Agent pays a supplier that doesn't exist", "refused: UnknownSupplier", async () =>
  refused(await call("requestPayment", "agent", { to: "Mallory Ltd", token: "OpenUSD", amount: "1" }), "UnknownSupplier"));
await check("guard", "Staff pays a non-supplier address", "refused on-chain rule: NotSupplier", async () =>
  refused(await call("requestPayment", SARAH, { to: "0x000000000000000000000000000000000000dEaD", token: "OpenUSD", amount: "1" }), "NotSupplier"));
await check("guard", "Risk Agent (no AI_AGENT role) tries to pay", "refused: MissingRole", async () =>
  refused(await call("requestPayment", "risk", { to: "CloudHost", token: "OpenUSD", amount: "1" }), "MissingRole"));

// ---------------------------------------------------------------- read back: balances, ledger
const vaultAfter = await ousd(vault), supplierAfter = await ousd(CLOUDHOST), acmeAfter = await ousd(ACME);
log(`waiting for the ledger to catch up…`);
const reqIds = results.flatMap((r) => (r.requestId ? [r.requestId] : []));
let ledger: db.ChainTx[] = [];
for (let i = 0; i < 24; i++) {
  ledger = (await db.chainTxs(sql, business.id, 500)) as db.ChainTx[];
  const linked = new Set(ledger.map((t) => t.request_id));
  if (reqIds.every((id) => linked.has(id))) break;
  await sleep(5000);
}
const requests = await Promise.all(reqIds.map((id) => db.requestById(sql, id)));
const report = {
  at: new Date().toISOString(),
  run: RUN,
  business: { slug: SLUG, id: business.id, gov, vault },
  limits: { OpenUSD: { fastCap: 5, dailyLimit: 50, agentCap: 2, agentDailyLimit: 10, autoCap: 1, autoDailyLimit: 3 } },
  balances: {
    vault: { before: fmt(vaultBefore), after: fmt(vaultAfter) },
    cloudHost: { before: fmt(supplierBefore), after: fmt(supplierAfter) },
    acmeDesign: { after: fmt(acmeAfter) },
  },
  results,
  requests: requests.map((r) => r && { id: r.id, fn: r.fn, amount: r.amount === null ? null : fmt(r.amount), status: r.status, bloxTxId: r.blox_tx_id?.toString(), releaseAt: r.release_at?.toISOString() }),
  ledger: ledger.map((t) => ({ hash: t.hash, block: t.block?.toString(), at: t.at?.toISOString(), tag: t.tag, label: t.label, status: t.status, from: t.from_address, to: t.to_address, feeWei: t.fee_wei?.toString(), requestId: t.request_id })),
};
writeFileSync(new URL("./agent-live-report.json", OUT), JSON.stringify(report, null, 2));
const passed = results.filter((r) => r.ok).length;
log(`${passed}/${results.length} checks passed · vault ${fmt(vaultBefore)} → ${fmt(vaultAfter)} OpenUSD · ledger ${ledger.length} txs`);
log(`report: services/e2e/out/agent-live-report.json`);
await sql.end();
process.exit(passed === results.length ? 0 : 1);
