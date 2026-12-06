// Live test on a REAL portal business (default: the first one with a Privy owner, or SLUG=…), through the RUNNING
// dev stack, so every step shows in that business's portal: Dashboard → Activity, Requests, Transactions.
//
// Agents call with their API key (as an MCP client would); teammates call as themselves (privy actor by email,
// the same identity the portal's BFF sends). Nothing here signs as the owner.
//
//   always      agent swap (small) · staff swap + approval (small) · staff swap over the cap (very large)
//               agent swap over its cap · Risk Agent tries to pay (no role)
//   payments    only when the business has an approved supplier (on-chain AND named in the portal):
//               agent pay + approval (small) · staff pay + approval (small) · staff payLarge → Risk Agent vetoes (large)
//               · payLarge left pending · pay over the daily limit · agent pay over its cap (very large)
//               Without one, the payment attempts run anyway and are refused (UnknownSupplier / NotSupplier).
//
// The agents' API keys are replaced (old ones stop working): the new ones are kept in out/<slug>-agent-keys.json
// (gitignored) and reused on the next run. Writes out/<slug>-report.json.
import { config } from "dotenv";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createPublicClient, erc20Abi, formatUnits, http, type Address } from "viem";
import { BusinessTreasuryAbi, CHAIN, TOKENS } from "@notslack/blox";
import * as db from "@notslack/db";
import { AUTH_HEADER, fromWire, signBody, sleep, toWire } from "@notslack/shared";

const ROOT = new URL("../../", import.meta.url).pathname;
const ENV = config({ path: `${ROOT}packages/blox/.env`, processEnv: {}, quiet: true }).parsed ?? {};
const LOCAL = config({ path: `${ROOT}main/.env.local`, processEnv: {}, quiet: true }).parsed ?? {};
const PORTAL = config({ path: `${ROOT}main/.env`, processEnv: {}, quiet: true }).parsed ?? {};
const ORCH = LOCAL.ORCHESTRATOR_URL ?? "http://127.0.0.1:7400";
const SECRET = LOCAL.ORCHESTRATOR_SHARED_SECRET ?? (() => { throw new Error("main/.env.local has no ORCHESTRATOR_SHARED_SECRET: start the dev stack"); })();
const client = createPublicClient({ chain: CHAIN, transport: http(ENV.RPC_URL) });
const sql = db.connect(process.env.DATABASE_URL ?? PORTAL.DATABASE_URL);
const OUT = new URL("./out/", import.meta.url);
if (!existsSync(OUT)) mkdirSync(OUT);

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const RUN = Date.now().toString(36).toUpperCase();
const E2E_ID = "e2e:live-business"; // stand-in Privy ids (one per teammate); unlinked again at the end so real sign-ins link normally

// ---------------------------------------------------------------- the business and its people
const [business] = process.env.SLUG
  ? await sql<db.Business[]>`SELECT * FROM business WHERE slug = ${process.env.SLUG}`
  : await sql<db.Business[]>`SELECT * FROM business WHERE owner_privy_user_id IS NOT NULL AND vault IS NOT NULL ORDER BY created_at LIMIT 1`;
if (!business?.vault || !business.gov_account) throw new Error("no live portal business found (set SLUG=…)");
const vault = business.vault as Address;
log(`business ${business.name ?? business.slug} (${business.slug}) · vault ${vault}`);

const agents = await sql<{ id: string; name: string; signer_ref: string; address: string; roles: string[] }[]>`
  SELECT id, name, signer_ref, address, roles FROM agent WHERE business_id = ${business.id} AND status = 'active' ORDER BY created_at`;
const members = await sql<{ id: string; name: string; email: string | null; roles: string[] }[]>`
  SELECT id, COALESCE(display_name, email) AS name, email, roles FROM member WHERE business_id = ${business.id} AND status = 'active' AND email IS NOT NULL ORDER BY created_at`;
const payer = agents.find((a) => a.roles.includes("AI_AGENT"));
const watchdog = agents.find((a) => !a.roles.includes("AI_AGENT") && a.roles.includes("VETOER"));
const requester = members.find((m) => m.roles.includes("REQUESTER"));
const approver = members.find((m) => m.roles.includes("FAST_APPROVER") && m.id !== requester?.id);
log(`agent ${payer?.name ?? "—"} · watchdog ${watchdog?.name ?? "—"} · requester ${requester?.name ?? "—"} · approver ${approver?.name ?? "—"}`);

// agent API keys: reuse the ones this script issued last time if they still match, else issue new ones
const KEYS = new URL(`./${business.slug}-agent-keys.json`, OUT);
const saved: Record<string, string> = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : {};
const keys: Record<string, string> = {};
for (const a of [payer, watchdog].filter(Boolean) as typeof agents) {
  const [row] = await sql<{ api_key_hash: string | null }[]>`SELECT api_key_hash FROM agent WHERE id = ${a.id}`;
  if (saved[a.name] && row?.api_key_hash === db.hashApiKey(saved[a.name])) {
    keys[a.name] = saved[a.name];
    continue;
  }
  keys[a.name] = `nsk_${randomBytes(24).toString("hex")}`;
  await db.upsertAgent(sql, { businessId: business.id, name: a.name, signerRef: a.signer_ref, address: a.address, roles: a.roles, apiKeyHash: db.hashApiKey(keys[a.name]) });
  await db.audit(sql, { businessId: business.id, actor: "owner", action: "agent.key.rotated", source: "e2e", payload: { id: a.id, name: a.name } });
  log(`  new API key for ${a.name} (saved to services/e2e/out/${business.slug}-agent-keys.json)`);
}
writeFileSync(KEYS, JSON.stringify(keys, null, 2));
chmodSync(KEYS, 0o600);

// ---------------------------------------------------------------- callers (as the MCP gateway / the portal BFF call the Orchestrator)
type Res = { status: number; body: any };
async function call(action: string, who: { agent: string } | { member: (typeof members)[number] }, input: Record<string, unknown> = {}): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: string;
  if ("agent" in who) {
    headers.authorization = `Bearer ${keys[who.agent]}`;
    body = toWire(input);
  } else {
    body = toWire({ actor: { kind: "privy", businessId: business.id, userId: `${E2E_ID}:${who.member.id}`, email: who.member.email }, ...input });
    headers[AUTH_HEADER] = signBody(SECRET, body);
  }
  const r = await fetch(`${ORCH}/v1/${action}`, { method: "POST", headers, body });
  return { status: r.status, body: fromWire(await r.text()) };
}
async function unlinkStandIn() {
  await sql`UPDATE member SET privy_user_id = NULL WHERE business_id = ${business.id} AND privy_user_id LIKE ${E2E_ID + ":%"}`;
  await sql`UPDATE member SET privy_user_id = NULL WHERE business_id = ${business.id} AND privy_user_id = ${E2E_ID}`;
}
await unlinkStandIn();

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
interface Result { size: string; flow: string; expect: string; ok: boolean; detail: string; requestId?: string }
const results: Result[] = [];
/** ONLY=<text> runs just the checks whose description contains it (e.g. ONLY="swaps 3"). */
const ONLY = process.env.ONLY;
async function check(size: string, flow: string, expect: string, fn: () => Promise<{ detail: string; requestId?: string }>) {
  if (ONLY && !flow.includes(ONLY)) return;
  try {
    const r = await fn();
    results.push({ size, flow, expect, ok: true, ...r });
    log(`✔ [${size}] ${flow} · ${r.detail}`);
  } catch (e) {
    results.push({ size, flow, expect, ok: false, detail: (e as Error).message });
    log(`✘ [${size}] ${flow} · ${(e as Error).message}`);
  }
}
const accepted = (r: Res, fn: string) => {
  if (r.status !== 200) throw new Error(`refused ${r.status} ${r.body.error}: ${r.body.reason ?? ""}`);
  if (r.body.fn !== fn) throw new Error(`routed to ${r.body.fn}, expected ${fn}`);
  return r.body.request as db.RequestRow;
};
const refused = (r: Res, ...codes: string[]) => {
  if (r.status !== 422 || !codes.includes(r.body.error)) throw new Error(`expected ${codes.join("/")}, got ${r.status} ${r.body.error ?? r.body.fn}: ${r.body.reason ?? r.body.next ?? ""}`);
  return { detail: `refused: ${r.body.error} (${r.body.reason}) · logged to Activity` };
};
async function terminal(id: string, want: "COMPLETED" | "CANCELLED") {
  const done = await waitFor(id, ["COMPLETED", "FAILED", "CANCELLED"]);
  if (done.status !== want) throw new Error(`${done.status}${done.error ? ` (${done.error})` : ""}, expected ${want}`);
  return done;
}
const bal = (token: Address) => client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [vault] });
const before = { OpenUSD: await bal(TOKENS.OpenUSD), USDC: await bal(TOKENS.USDC) };
log(`vault: ${formatUnits(before.OpenUSD, 6)} OpenUSD · ${formatUnits(before.USDC, 6)} USDC · run ${RUN}`);

// an approved supplier = in the portal's list AND allowed on-chain
const suppliers = await sql<{ name: string; address: string }[]>`SELECT name, address FROM supplier WHERE business_id = ${business.id}`;
let supplier: { name: string; address: string } | undefined;
for (const s of suppliers)
  if (await client.readContract({ address: vault, abi: BusinessTreasuryAbi, functionName: "isSupplier", args: [s.address as Address] })) { supplier = s; break; }
const [pendingSupplier] = await sql<{ details: any; release_at: Date }[]>`
  SELECT details, release_at FROM request WHERE business_id = ${business.id} AND fn = 'setRecipient' AND status = 'PENDING' ORDER BY created_at DESC LIMIT 1`;
log(supplier ? `approved supplier: ${supplier.name}` : `no approved supplier yet${pendingSupplier ? ` (${pendingSupplier.details?.supplierName} releasable after ${pendingSupplier.release_at.toISOString()})` : ""}: payments will be refused`);

// ---------------------------------------------------------------- swaps (real on-chain value moves, no supplier needed)
if (payer)
  await check("small", `${payer.name} swaps 5 OpenUSD → USDC`, "agentSwap COMPLETED, one signature", async () => {
    const req = accepted(await call("swap", { agent: payer.name }, { tokenIn: "OpenUSD", tokenOut: "USDC", amountIn: "5", reason: `live test ${RUN}` }), "agentSwap");
    await terminal(req.id, "COMPLETED");
    return { detail: "agentSwap COMPLETED", requestId: req.id };
  });
// the reverse of the agent's swap: brings the (shallow, testnet) pool back toward the oracle price
if (requester && approver)
  await check("small", `${requester.name} swaps 3 USDC → OpenUSD, ${approver.name} approves`, "PENDING → approved → COMPLETED", async () => {
    const req = accepted(await call("swap", { member: requester }, { tokenIn: "USDC", tokenOut: "OpenUSD", amountIn: "3", reason: `live test ${RUN}` }), "swap");
    await waitFor(req.id, ["PENDING"]);
    accepted(await call("approve", { member: approver }, { requestId: req.id }), "swap");
    await terminal(req.id, "COMPLETED");
    return { detail: "swap approved → COMPLETED", requestId: req.id };
  });
if (payer)
  await check("very large", `${payer.name} swaps 250 OpenUSD (over its 200 cap)`, "refused", async () =>
    refused(await call("swap", { agent: payer.name }, { tokenIn: "OpenUSD", tokenOut: "USDC", amountIn: "250" }), "AboveAgentSwapCap", "AboveAgentCap", "AgentSwapCooldown"));
if (requester)
  await check("very large", `${requester.name} swaps 2,000 OpenUSD (over the 1,000 swap cap)`, "refused", async () =>
    refused(await call("swap", { member: requester }, { tokenIn: "OpenUSD", tokenOut: "USDC", amountIn: "2000" }), "AboveSwapCap", "SwapBudget"));

// ---------------------------------------------------------------- payments
const to = supplier?.name ?? pendingSupplier?.details?.supplierName ?? "Sumsub latest";
const toAddr = supplier?.address ?? pendingSupplier?.details?.supplierAddress;
if (supplier && payer && requester && approver) {
  await check("small", `${payer.name} pays 2 OpenUSD to ${to}, ${approver.name} approves`, "agentPay → approved → COMPLETED", async () => {
    const req = accepted(await call("requestPayment", { agent: payer.name }, { to, token: "OpenUSD", amount: "2", ref: `INV-${RUN}-1` }), "agentPay");
    await waitFor(req.id, ["PENDING"]);
    accepted(await call("approve", { member: approver }, { requestId: req.id }), "agentPay");
    await terminal(req.id, "COMPLETED");
    return { detail: "agentPay COMPLETED", requestId: req.id };
  });
  await check("small", `${requester.name} pays 10 OpenUSD to ${to}, ${approver.name} approves`, "pay → approved → COMPLETED", async () => {
    const req = accepted(await call("requestPayment", { member: requester }, { to, token: "OpenUSD", amount: "10", ref: `INV-${RUN}-2` }), "pay");
    await waitFor(req.id, ["PENDING"]);
    accepted(await call("approve", { member: approver }, { requestId: req.id }), "pay");
    await terminal(req.id, "COMPLETED");
    return { detail: "pay COMPLETED", requestId: req.id };
  });
  await check("large", `${requester.name} pays 600 OpenUSD (over the 500 fast cap)${watchdog ? `, ${watchdog.name} vetoes` : ""}`, "payLarge held 24h → vetoed", async () => {
    const req = accepted(await call("requestPayment", { member: requester }, { to, token: "OpenUSD", amount: "600", ref: `INV-${RUN}-BIG-1` }), "payLarge");
    const p = await waitFor(req.id, ["PENDING"]);
    if (!watchdog) return { detail: `held until ${p.release_at?.toISOString()}`, requestId: req.id };
    accepted(await call("veto", { agent: watchdog.name }, { requestId: req.id, reason: `live test ${RUN}: unusual size` }), "payLarge");
    await terminal(req.id, "CANCELLED");
    return { detail: `held until ${p.release_at?.toISOString()}, vetoed → CANCELLED`, requestId: req.id };
  });
  await check("large", `${requester.name} pays 520 OpenUSD, left for the owner's release`, "payLarge PENDING 24h", async () => {
    const req = accepted(await call("requestPayment", { member: requester }, { to, token: "OpenUSD", amount: "520", ref: `INV-${RUN}-BIG-2` }), "payLarge");
    const p = await waitFor(req.id, ["PENDING"]);
    return { detail: `held until ${p.release_at?.toISOString()}: release it from Requests`, requestId: req.id };
  });
  await check("very large", `${requester.name} pays 6,000 OpenUSD (over the 5,000 daily limit)`, "refused: DailyLimit", async () =>
    refused(await call("requestPayment", { member: requester }, { to, token: "OpenUSD", amount: "6000" }), "DailyLimit"));
  await check("very large", `${payer.name} pays 300 OpenUSD (over its 200 cap)`, "refused: AboveAgentCap", async () =>
    refused(await call("requestPayment", { agent: payer.name }, { to, token: "OpenUSD", amount: "300" }), "AboveAgentCap"));
} else {
  if (payer)
    await check("small", `${payer.name} pays 2 OpenUSD to ${to}`, "refused: not an approved supplier yet", async () =>
      refused(await call("requestPayment", { agent: payer.name }, { to, token: "OpenUSD", amount: "2" }), "UnknownSupplier"));
  if (requester && toAddr) {
    await check("large", `${requester.name} pays 600 OpenUSD to ${to} (${String(toAddr).slice(0, 8)}…)`, "refused on-chain: NotSupplier", async () =>
      refused(await call("requestPayment", { member: requester }, { to: toAddr, token: "OpenUSD", amount: "600" }), "NotSupplier"));
    await check("very large", `${requester.name} pays 6,000 OpenUSD to ${to}`, "refused", async () =>
      refused(await call("requestPayment", { member: requester }, { to: toAddr, token: "OpenUSD", amount: "6000" }), "NotSupplier", "DailyLimit"));
  }
}
if (watchdog)
  await check("guard", `${watchdog.name} (watchdog, no AI_AGENT role) tries to pay`, "refused: MissingRole", async () =>
    refused(await call("requestPayment", { agent: watchdog.name }, { to, token: "OpenUSD", amount: "1" }), "MissingRole"));
if (payer)
  await check("guard", `${payer.name} pays a raw 0x address`, "refused: AddressNotAllowed", async () =>
    refused(await call("requestPayment", { agent: payer.name }, { to: "0x000000000000000000000000000000000000dEaD", token: "OpenUSD", amount: "1" }), "AddressNotAllowed"));

// ---------------------------------------------------------------- read back
await unlinkStandIn();
const after = { OpenUSD: await bal(TOKENS.OpenUSD), USDC: await bal(TOKENS.USDC) };
const ids = results.flatMap((r) => (r.requestId ? [r.requestId] : []));
let ledger: db.ChainTx[] = [];
for (let i = 0; i < 24; i++) {
  ledger = (await db.chainTxs(sql, business.id, 500)) as db.ChainTx[];
  if (ids.every((id) => ledger.some((t) => t.request_id === id))) break;
  await sleep(5000);
}
const runLedger = ledger.filter((t) => ids.includes(t.request_id ?? ""));
const report = {
  at: new Date().toISOString(),
  run: RUN,
  business: { slug: business.slug, name: business.name, vault },
  supplier: supplier?.name ?? null,
  balances: { before: { OpenUSD: formatUnits(before.OpenUSD, 6), USDC: formatUnits(before.USDC, 6) }, after: { OpenUSD: formatUnits(after.OpenUSD, 6), USDC: formatUnits(after.USDC, 6) } },
  results,
  transactions: runLedger.map((t) => ({ hash: t.hash, tag: t.tag, label: t.label, status: t.status, requestId: t.request_id })),
};
writeFileSync(new URL(`./${business.slug}-report.json`, OUT), JSON.stringify(report, null, 2));
const passed = results.filter((r) => r.ok).length;
log(`${passed}/${results.length} checks passed · OpenUSD ${formatUnits(before.OpenUSD, 6)} → ${formatUnits(after.OpenUSD, 6)} · USDC ${formatUnits(before.USDC, 6)} → ${formatUnits(after.USDC, 6)} · ${runLedger.length} txs on the Transactions tab`);
await sql.end();
process.exit(passed === results.length ? 0 : 1);
