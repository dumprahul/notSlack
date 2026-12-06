// P6 exit gate (build-plan §10): every Orchestrator flow end-to-end on Base Sepolia, and every refusal carries
// the vault's own reason. Real Signer (HTTP + HMAC), Relayer (BullMQ), Indexer and Orchestrator (HTTP + HMAC /
// agent API key) in one process, against a fresh "p6-live" business (owner account index P6_INDEX, default 1; auto-pay ON).
//
//   10.1 pay · reject          10.2 payLarge → veto, and one left for release after 24h
//   10.3 agentPay + approval   10.4 agentAutoPay (repeat invoice, autoCap, supplier monthly cap)
//   10.5 agentSwap             10.6 staff swap ETH → OpenUSD          config change as a delayed owner request
//   10.7 pause → refused while paused → unpause requested (24h)       (pause runs last: it blocks everything)
//
//   needs: Postgres, Redis, packages/blox/.env from the P4 live test. Resumable: services/e2e/out/p6-state.json.
import { config } from "dotenv";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createPublicClient, createWalletClient, erc20Abi, http, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CHAIN, NOTSLACK, OpenUSDAbi, TOKENS, defaultPolicy, formatReport, localSigner, onboardBusiness, type OnboardState, type Org, type Wallet } from "@notslack/blox";
import * as db from "@notslack/db";
import { AUTH_HEADER, fromWire, signBody, sleep, toWire } from "@notslack/shared";
import { LocalEnvBackend, PrivyBackend, RoutingBackend, createSigner, createSignerServer, privyConfigFromEnv } from "@notslack/signer";
import { createRelayer, relayQueue, relayWorker } from "@notslack/relayer";
import { createIndexer, type StatusUpdate } from "@notslack/indexer";
import { createOrchestrator, createOrchestratorServer } from "@notslack/orchestrator";

const ENV_PATH = new URL("../../packages/blox/.env", import.meta.url).pathname;
const ENV = config({ path: ENV_PATH, processEnv: {}, quiet: true }).parsed ?? {};
if (!ENV.LIVE_RISK_PK) {
  // Risk Agent (spec §8: VETOER + GUARDIAN) — a test-only key, appended to the gitignored .env like the P4 keys
  ENV.LIVE_RISK_PK = generatePrivateKey();
  appendFileSync(ENV_PATH, `LIVE_RISK_PK=${ENV.LIVE_RISK_PK}\n`);
}
const need = (k: string) => (ENV[k] as Hex) ?? (() => { throw new Error(`${k} missing in packages/blox/.env (run the P4 live test first)`); })();
// P6_INDEX picks the owner account index: the gate ends paused, so a rerun the same day needs a fresh business.
const INDEX = BigInt(process.env.P6_INDEX ?? "1");
const SLUG = INDEX === 1n ? "p6-live" : `p6-live-${INDEX}`, TEAM = `T_${SLUG.toUpperCase().replace(/-/g, "_")}`;
const OUT = new URL("./out/", import.meta.url), STATE = new URL(`./out/${SLUG}.json`, import.meta.url);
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
const supplier = addr("LIVE_SUPPLIER_PK");

// P6_PRIVY=REQUESTER,APPROVER,AGENT puts those principals on Privy server wallets (signed in Privy's enclave through
// the Signer's `privy:` backend); the rest keep local test keys. Privy creds: env or main/.env (APP_PRIVY_*).
const PRIVY_ENV = config({ path: new URL("../../main/.env", import.meta.url).pathname, processEnv: {}, quiet: true }).parsed ?? {};
const privy = new PrivyBackend(privyConfigFromEnv({ ...PRIVY_ENV, ...process.env }));
const ON_PRIVY = new Set((process.env.P6_PRIVY ?? "").split(",").map((x) => x.trim()).filter(Boolean));
const ROLES = ["REQUESTER", "APPROVER", "VETOER", "GUARDIAN", "AGENT", "RISK"] as const;
type Role = (typeof ROLES)[number];
const who = {} as Record<Role, { ref: string; address: Address }>;
for (const r of ROLES) {
  if (!ON_PRIVY.has(r)) {
    who[r] = { ref: `local:${r}`, address: addr(`LIVE_${r}_PK`) };
    continue;
  }
  const saved = (state.privy as Record<string, { ref: string; address: Address }> | undefined)?.[r];
  const w = saved ?? (await privy.createWallet(`notslack ${SLUG} ${r.toLowerCase()}`));
  who[r] = { ref: w.ref, address: w.address };
  save({ privy: { ...((state.privy as object) ?? {}), [r]: who[r] } });
  console.log(`${r} on Privy wallet ${w.ref} ${w.address}`);
}

async function fund(to: Address, eth: string) {
  if ((await client.getBalance({ address: to })) >= parseEther(eth) / 2n) return;
  await client.waitForTransactionReceipt({ hash: await funder.sendTransaction({ to, value: parseEther(eth) }) });
  log(`  funded ${to} with ${eth} ETH`);
}

// ---------------------------------------------------------------- chain: the p6-live business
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
// testnet-sized limits (×0.01): OpenUSD fastCap 5, daily 50, agentCap 2, autoCap 1, agentSwapCap 2; ETH swapCap 0.004
const OPENUSD_MONTHLY_AUTO = 2_000_000n;
await fund(broadcaster.account.address, "0.02");
await fund(owner.account.address, "0.002");
await fund(who.REQUESTER.address, "0.001"); // staff requests are on-chain txs from the requester's own wallet
const onboarded = await onboardBusiness({
  client,
  ownerWallet: owner,
  ownerSigner: localSigner(need("LIVE_OWNER_PK")),
  broadcaster,
  org,
  slug: SLUG,
  index: INDEX,
  setup: {
    suppliers: [supplier],
    policies: { USDC: defaultPolicy("USDC", 0.01), OpenUSD: defaultPolicy("OpenUSD", 0.01), ETH: defaultPolicy("ETH", 0.01) },
    autoPayEnabled: true,
    autoPay: [{ supplier, token: "OpenUSD", monthlyCap: OPENUSD_MONTHLY_AUTO }],
  },
  state,
  save: (s) => save({ ...s }),
  log,
});
if (!onboarded.report.ok) {
  console.log(formatReport(onboarded.report));
  throw new Error(`${SLUG} readBack failed`);
}
const { gov, vault } = onboarded;
log(`${SLUG} · 0xGov ${gov} · vault ${vault} · readBack ${onboarded.report.checks.length} checks ok`);

// vault float: OpenUSD (we are the minter), a little ETH for the staff swap
const ousd = (a: Address) => client.readContract({ address: TOKENS.OpenUSD, abi: erc20Abi, functionName: "balanceOf", args: [a] });
if ((await ousd(vault)) < 20_000_000n)
  await client.waitForTransactionReceipt({ hash: await funder.writeContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "mint", args: [vault, 40_000_000n] }) });
await fund(vault, "0.003");

// ---------------------------------------------------------------- DB: who is who
const sql = db.connect();
await db.migrate(sql);
const business = await db.upsertBusiness(sql, { slug: SLUG, ownerWallet: org.owner, factory: NOTSLACK.BusinessFactory, gov, vault, slackTeamId: TEAM });
const people = [
  { slack: "U_SARAH", name: "Sarah", ref: "REQUESTER", roles: ["REQUESTER", "VETOER"] },
  { slack: "U_PRIYA", name: "Priya", ref: "APPROVER", roles: ["FAST_APPROVER", "VETOER"] },
  { slack: "U_DEV", name: "Dev", ref: "VETOER", roles: ["VETOER"] },
  { slack: "U_MEERA", name: "Meera", ref: "GUARDIAN", roles: ["GUARDIAN"] },
];
for (const p of people)
  await db.upsertMember(sql, { businessId: business.id, slackUserId: p.slack, displayName: p.name, signerRef: who[p.ref as Role].ref, address: who[p.ref as Role].address, roles: p.roles });
const apiKey = `nsk_${randomBytes(24).toString("hex")}`; // fresh each run; only its hash is stored
await db.upsertAgent(sql, { businessId: business.id, name: "Invoice Bot", signerRef: who.AGENT.ref, address: who.AGENT.address, roles: ["AI_AGENT"], apiKeyHash: db.hashApiKey(apiKey) });
await db.upsertSupplier(sql, { businessId: business.id, name: "CloudHost", address: supplier, autoPay: true });
await db.upsertSupplier(sql, { businessId: business.id, name: "Acme Design", address: "0x000000000000000000000000000000000000ac3e", autoPay: false });
const riskKey = `nsk_${randomBytes(24).toString("hex")}`;
await db.upsertAgent(sql, { businessId: business.id, name: "Risk Agent", signerRef: who.RISK.ref, address: who.RISK.address, roles: ["VETOER", "GUARDIAN"], apiKeyHash: db.hashApiKey(riskKey) });

// ---------------------------------------------------------------- services
const listen = async (s: import("node:http").Server) => {
  s.listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};
const signerSecret = randomBytes(32).toString("hex"), orchSecret = randomBytes(32).toString("hex");
const keys = Object.fromEntries(["REQUESTER", "APPROVER", "VETOER", "GUARDIAN", "AGENT", "RISK"].map((r) => [`SIGNER_KEY_${r}`, need(`LIVE_${r}_PK`)]));
const signer = createSigner({ sql, client, backend: new RoutingBackend({ local: new LocalEnvBackend(keys), privy }), rpcUrl: ENV.RPC_URL });
const signerServer = createSignerServer(signer, signerSecret);
const signerUrl = await listen(signerServer);
const redis = { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" };
const worker = relayWorker(createRelayer({ sql, client, broadcaster, funder, signerUrl, signerSecret }), redis);
const { queue, enqueue } = relayQueue(redis);
const updates: StatusUpdate[] = [];
const stop = new AbortController();
const indexing = createIndexer({ sql, client, notify: async (u) => void updates.push(u), startBlock: (_g, head) => head - 5n }).run(2000, stop.signal);
const orchServer = createOrchestratorServer(createOrchestrator({ sql, client, enqueue }), orchSecret);
const orchUrl = await listen(orchServer);
log(`services up · signer ${signerUrl} · orchestrator ${orchUrl}`);

// ---------------------------------------------------------------- callers, exactly as Slack / the portal / an agent would call
type Res = { status: number; body: any };
async function call(action: string, actor: { slack: string } | "owner" | "agent" | "risk", input: Record<string, unknown> = {}): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: string;
  if (actor === "agent" || actor === "risk") {
    headers.authorization = `Bearer ${actor === "risk" ? riskKey : apiKey}`;
    body = toWire(input);
  } else {
    const a = actor === "owner" ? { kind: "owner", businessId: business.id } : { kind: "slack", teamId: TEAM, userId: actor.slack };
    body = toWire({ actor: a, ...input });
    headers[AUTH_HEADER] = signBody(orchSecret, body);
  }
  const r = await fetch(`${orchUrl}/v1/${action}`, { method: "POST", headers, body });
  return { status: r.status, body: fromWire(await r.text()) };
}
const SARAH = { slack: "U_SARAH" }, PRIYA = { slack: "U_PRIYA" }, DEV = { slack: "U_DEV" }, MEERA = { slack: "U_MEERA" };

async function waitFor(id: string, want: db.RequestStatus[], timeoutMs = 150_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await db.requestById(sql, id);
    if (r && want.includes(r.status)) return r;
    if (r?.status === "ERROR") throw new Error(`request ${id} ERROR: ${r.error}`);
    if (Date.now() > until) throw new Error(`request ${id} stuck in ${r?.status}`);
    await sleep(1000);
  }
}

const results: { flow: string; ok: boolean; detail: string }[] = [];
async function check(flow: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ flow, ok: true, detail });
    log(`✔ ${flow} · ${detail}`);
  } catch (e) {
    results.push({ flow, ok: false, detail: (e as Error).message });
    log(`✘ ${flow} · ${(e as Error).message}`);
  }
}
function accepted(r: Res, fn: string) {
  if (r.status !== 200) throw new Error(`refused ${r.status} ${r.body.error}: ${r.body.reason ?? ""}`);
  if (r.body.fn !== fn) throw new Error(`routed to ${r.body.fn}, expected ${fn}`);
  return r.body.request as db.RequestRow;
}
function refused(r: Res, code: string) {
  if (r.status !== 422 || r.body.error !== code) throw new Error(`expected ${code}, got ${r.status} ${r.body.error ?? r.body.fn}`);
  return `refused: ${code} (${r.body.reason})`;
}
async function terminal(id: string, want: "COMPLETED" | "CANCELLED") {
  const done = await waitFor(id, ["COMPLETED", "FAILED", "CANCELLED"]);
  if (done.status !== want) throw new Error(`${done.status}${done.error ? ` (${done.error})` : ""}, expected ${want}`);
  return done;
}
const ownerSends = async (tx: { to: Address; data: Hex; gas: bigint; value: bigint }) =>
  owner.sendTransaction({ to: tx.to, data: tx.data, gas: tx.gas, value: tx.value }); // the portal's passkey tap

let ok = false;
try {
  const supplierBefore = await ousd(supplier);

  // 10.1 pay
  await check("10.1 pay 1 OpenUSD → Priya approves", async () => {
    const req = accepted(await call("requestPayment", SARAH, { to: "cloudhost", token: "OpenUSD", amount: "1", ref: "INV-P6-1" }), "pay");
    const p = await waitFor(req.id, ["PENDING"]);
    accepted(await call("approve", PRIYA, { requestId: req.id }), "pay");
    await terminal(req.id, "COMPLETED");
    return `txId ${p.blox_tx_id} COMPLETED`;
  });
  await check("10.1 pay over today's budget", async () => refused(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "60" }), "DailyLimit"));
  await check("10.1 pay a non-supplier address", async () => refused(await call("requestPayment", SARAH, { to: "0x000000000000000000000000000000000000dEaD", token: "OpenUSD", amount: "1" }), "NotSupplier"));
  await check("10.1 reject (signed cancel)", async () => {
    const req = accepted(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "2" }), "pay");
    await waitFor(req.id, ["PENDING"]);
    await call("reject", PRIYA, { requestId: req.id, reason: "duplicate" });
    await terminal(req.id, "CANCELLED");
    return "CANCELLED";
  });

  // 10.2 payLarge: veto one, leave one for the owner's release after 24h
  await check("10.2 payLarge 6 → Dev vetoes", async () => {
    const req = accepted(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "6", ref: "INV-P6-BIG-1" }), "payLarge");
    const p = await waitFor(req.id, ["PENDING"]);
    if (!p.release_at || p.release_at.getTime() < Date.now() + 23 * 3600_000) throw new Error(`releaseAt ${p.release_at?.toISOString()}`);
    accepted(await call("veto", DEV, { requestId: req.id, reason: "not this month" }), "payLarge");
    await terminal(req.id, "CANCELLED");
    return `releaseAt ${p.release_at.toISOString()}, vetoed → CANCELLED`;
  });
  await check("10.2 payLarge 7 waits 24h; early release refused", async () => {
    const req = accepted(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "7", ref: "INV-P6-BIG-2" }), "payLarge");
    const p = await waitFor(req.id, ["PENDING"]);
    save({ releaseLater: [...((state.releaseLater as unknown[]) ?? []), { requestId: req.id, fn: "payLarge", txId: p.blox_tx_id, releaseAt: p.release_at }] });
    return `${refused(await call("releaseTx", "owner", { requestId: req.id }), "BeforeReleaseTime")}; release after ${p.release_at!.toISOString()}`;
  });
  await check("10.2 Priya can't one-click a payLarge", async () => {
    const id = (state.releaseLater as { requestId: string }[]).at(-1)!.requestId;
    return refused(await call("approve", PRIYA, { requestId: id }), "NotApprovable");
  });

  // 10.3 agentPay
  await check("10.3 agent requests 1 OpenUSD → Priya approves", async () => {
    const req = accepted(await call("requestPayment", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1", ref: "INV-P6-AG-1", reason: "monthly hosting" }), "agentPay");
    await waitFor(req.id, ["PENDING"]);
    await call("approve", PRIYA, { requestId: req.id });
    await terminal(req.id, "COMPLETED");
    return "COMPLETED";
  });
  await check("10.3 agentPay above agentCap", async () => refused(await call("requestPayment", "agent", { to: "CloudHost", token: "OpenUSD", amount: "3" }), "AboveAgentCap"));
  await check("10.3 agent can't type an address (spec §6.4)", async () => refused(await call("requestPayment", "agent", { to: supplier, token: "OpenUSD", amount: "1" }), "AddressNotAllowed"));
  await check("10.3 agent can't approve", async () => {
    const r = await call("approve", "agent", { requestId: "6f1d3a52-6b0b-4b8e-9d0e-0a8c4b1f2e3d" });
    if (r.status !== 403) throw new Error(`status ${r.status}`);
    return "403";
  });

  // 10.4 agentAutoPay
  const inv = `P6-${Date.now()}`;
  await check("10.4 auto-pay 1 OpenUSD (one signature, no human)", async () => {
    const req = accepted(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1", invoice: `${inv}-A` }), "agentAutoPay");
    await terminal(req.id, "COMPLETED");
    const again = await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1", invoice: `${inv}-A` });
    if (again.body.next !== "already requested" || again.body.request.id !== req.id) throw new Error("repeat invoice made a second request");
    return "COMPLETED; repeat of the same invoice returns the same request";
  });
  await check("10.4 auto-pay above autoCap", async () => refused(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1.5", invoice: `${inv}-X` }), "AboveAutoCap"));
  await check("10.4 supplier monthly cap", async () => {
    const b = accepted(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1", invoice: `${inv}-B` }), "agentAutoPay");
    await terminal(b.id, "COMPLETED");
    return `2nd auto-pay COMPLETED (month = cap 2); 3rd ${refused(await call("autoPay", "agent", { to: "CloudHost", token: "OpenUSD", amount: "1", invoice: `${inv}-C` }), "SupplierMonthlyCap")}`;
  });
  await check("10.4 auto-pay only to eligible suppliers", async () => refused(await call("autoPay", "agent", { to: "Acme Design", token: "OpenUSD", amount: "1", invoice: `${inv}-ACME` }), "NotAutoPaySupplier"));
  await check("10.4 get_policy / list_suppliers views (spec §13.3)", async () => {
    const v = (await call("overview", "agent")).body;
    const ousdRow = v.tokens.find((t: any) => t.token === "OpenUSD");
    const cloud = v.suppliers.find((x: any) => x.name === "CloudHost");
    if (cloud.monthLeft.OpenUSD !== "0") throw new Error(`CloudHost monthLeft ${JSON.stringify(cloud.monthLeft)}`);
    if (ousdRow.leftToday.autoPay !== "1") throw new Error(`autoPay left today ${ousdRow.leftToday.autoPay}`);
    return `CloudHost month left ${cloud.monthLeft.OpenUSD} OpenUSD · auto-pay left today ${ousdRow.leftToday.autoPay} · agent caps ${JSON.stringify({ agentPay: ousdRow.caps.agentPay, autoPay: ousdRow.caps.autoPay })} · lock ${v.timeLock.text}`;
  });
  await check("10.4 staff can't auto-pay", async () => refused(await call("autoPay", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "1", invoice: `${inv}-S` }), "MissingRole"));

  // 10.5 agentSwap
  await check("10.5 agent swaps 1 OpenUSD → USDC", async () => {
    const usdcBefore = await client.readContract({ address: TOKENS.USDC, abi: erc20Abi, functionName: "balanceOf", args: [vault] });
    const req = accepted(await call("swap", "agent", { tokenIn: "OpenUSD", tokenOut: "USDC", amountIn: "1" }), "agentSwap");
    await terminal(req.id, "COMPLETED");
    const got = (await client.readContract({ address: TOKENS.USDC, abi: erc20Abi, functionName: "balanceOf", args: [vault] })) - usdcBefore;
    if (got <= 0n) throw new Error("no USDC came back");
    // The indexer reads the hook's GuardedSwap event from the receipt: amountOut must equal what the vault received.
    const row = await db.requestById(sql, req.id);
    if (row?.details.amountOut !== got.toString()) throw new Error(`indexer amountOut ${row?.details.amountOut} ≠ vault +${got}`);
    return `COMPLETED through the guard hook, vault +${got} USDC units (= GuardedSwap amountOut)`;
  });
  await check("10.5 guard hook view: limits, live pool deviation, agent cooldown", async () => {
    const g = (await call("overview", "agent")).body.swapGuard;
    if (g.maxDeviationBps !== 150 || g.maxSwapUsd !== "250000" || g.agentCooldownSec !== 60) throw new Error(`limits ${JSON.stringify(g)}`);
    const p = g.pools.find((x: any) => x.name === "USDC_OpenUSD");
    if (!p?.guarded || !p.agentAllowed || !p.tradable) throw new Error(`pool ${JSON.stringify(p)}`);
    if (!(g.agentReadyIn > 0 && g.agentReadyIn <= 60)) throw new Error(`agentReadyIn ${g.agentReadyIn} right after a swap`);
    return `±${g.maxDeviationBps} bps · $${g.maxSwapUsd} · ${g.pools.map((x: any) => `${x.name} ${x.deviationBps} bps`).join(", ")} · agent ready in ${g.agentReadyIn}s`;
  });
  await check("10.5 agentSwap above agentSwapCap", async () => refused(await call("swap", "agent", { tokenIn: "OpenUSD", tokenOut: "USDC", amountIn: "3" }), "AboveAgentSwapCap"));

  // 10.6 staff swap including ETH. The testnet ETH/USDC pools are faucet-thin (~18 USDC): 0.001 ETH moves the price
  // ~1%, past the vault's 50 bps slippage, so the check swaps 0.0001 ETH (~10 bps impact). If a pool drifts from the
  // oracle the swap is still refused with BelowOracleFloor: run contracts/script/Rebalance.s.sol first.
  await check("10.6 Sarah swaps 0.0001 ETH → USDC, Priya approves", async () => {
    const usdc = () => client.readContract({ address: TOKENS.USDC, abi: erc20Abi, functionName: "balanceOf", args: [vault] });
    const before = await usdc();
    const req = accepted(await call("swap", SARAH, { tokenIn: "ETH", tokenOut: "USDC", amountIn: "0.0001", reason: "top up stablecoin float" }), "swap");
    await waitFor(req.id, ["PENDING"]);
    await call("approve", PRIYA, { requestId: req.id });
    await terminal(req.id, "COMPLETED");
    return `COMPLETED, vault +${(await usdc()) - before} USDC units`;
  });
  await check("10.6 swap above swapCap", async () => refused(await call("swap", SARAH, { tokenIn: "ETH", tokenOut: "USDC", amountIn: "0.01" }), "AboveSwapCap"));

  // config change: a delayed owner request (passkey in the portal; here the owner key stands in)
  await check("config: setSwapParams as a 24h owner request", async () => {
    const r = await call("ownerRequest", "owner", { fn: "setSwapParams", args: [50, 12], reason: "allow 12 agent swaps a day" });
    if (r.status !== 200) throw new Error(`${r.status} ${r.body.error}`);
    const hash = await ownerSends(r.body.tx);
    const t = await call("trackOwnerTx", "owner", { requestId: r.body.request.id, hash });
    if (t.body.status !== "PENDING") throw new Error(`tracked as ${t.body.status}`);
    save({ releaseLater: [...((state.releaseLater as unknown[]) ?? []), { requestId: t.body.id, fn: "setSwapParams", txId: t.body.blox_tx_id, releaseAt: t.body.release_at }] });
    return `PENDING txId ${t.body.blox_tx_id}, release after ${new Date(t.body.release_at).toISOString()}`;
  });
  await check("config: Risk Agent vetoes a pending setting change (spec §8.1)", async () => {
    const r = await call("ownerRequest", "owner", { fn: "setSwapParams", args: [50, 5] });
    const t = await call("trackOwnerTx", "owner", { requestId: r.body.request.id, hash: await ownerSends(r.body.tx) });
    if (t.body.status !== "PENDING") throw new Error(`tracked as ${t.body.status}`);
    accepted(await call("veto", "risk", { requestId: t.body.id, reason: "agent swap count lowered without a ticket" }), "setSwapParams");
    await terminal(t.body.id, "CANCELLED");
    return "setSwapParams vetoed → CANCELLED";
  });
  await check("config: Invoice Bot can't veto", async () => refused(await call("veto", "agent", { requestId: (state.releaseLater as { requestId: string }[]).at(-1)!.requestId }), "MissingRole"));
  await check("config: Sarah can't change settings", async () => refused(await call("ownerRequest", SARAH, { fn: "setSwapParams", args: [50, 12] }), "MissingRole"));

  // 10.7 pause (last), refused while paused, unpause requested
  await check("10.7 Invoice Bot can't pause", async () => refused(await call("pause", "agent", { reason: "x" }), "MissingRole"));
  await check("10.7 Risk Agent pauses (GUARDIAN, spec §10.7)", async () => {
    const req = accepted(await call("pause", "risk", { reason: "burst of odd auto-payments" }), "pause");
    await terminal(req.id, "COMPLETED");
    return "COMPLETED";
  });
  await check("10.7 Meera (human guardian) can pause too", async () => {
    const req = accepted(await call("pause", MEERA, { reason: "confirming" }), "pause");
    await terminal(req.id, "COMPLETED");
    return "COMPLETED";
  });
  await check("10.7 payments refused while paused", async () => refused(await call("requestPayment", SARAH, { to: "CloudHost", token: "OpenUSD", amount: "1" }), "IsPaused"));
  await check("10.7 unpause is a 24h owner request", async () => {
    const r = await call("ownerRequest", "owner", { fn: "unpause", args: [] });
    const hash = await ownerSends(r.body.tx);
    const t = await call("trackOwnerTx", "owner", { requestId: r.body.request.id, hash });
    if (t.body.status !== "PENDING") throw new Error(`tracked as ${t.body.status}`);
    save({ releaseLater: [...((state.releaseLater as unknown[]) ?? []), { requestId: t.body.id, fn: "unpause", txId: t.body.blox_tx_id, releaseAt: t.body.release_at }] });
    return `PENDING txId ${t.body.blox_tx_id}`;
  });

  const paid = (await ousd(supplier)) - supplierBefore;
  log(`supplier received ${paid} OpenUSD units (expected 1+1+1+1 = 4000000)`);
  ok = results.every((r) => r.ok) && paid === 4_000_000n;

  console.log("\nindexer updates:", updates.map((u) => `${u.status}${u.error ? `(${u.error})` : ""}`).join(" "));
  console.log("\naudit trail (oldest first):");
  for (const e of (await db.auditTrail(sql, business.id, 40)).reverse()) console.log(`  ${e.at.toISOString().slice(11, 19)} ${e.source.padEnd(13)} ${e.actor.slice(0, 12).padEnd(12)} ${e.action}`);
} finally {
  stop.abort();
  await worker.close();
  await queue.close();
  for (const s of [signerServer, orchServer]) {
    s.closeAllConnections();
    s.close();
  }
  await indexing.catch(() => {});
  await sql.end();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
log(ok ? "✅ P6 exit gate passed" : "❌ P6 exit gate failed");
process.exit(ok ? 0 : 1);
