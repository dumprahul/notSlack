// P4 exit gate: onboarding steps 3, 4, 7, 8 on Base Sepolia using ONLY @notslack/blox, then readBack.
// Plus a smoke test of the SIGNED path (pay) and a decoded FAILED record.
//
//   packages/blox/.env (gitignored): RPC_URL, FUNDER_PK (pays drips + OpenUSD), BROADCASTER_PK
//   npm run test:live            → mints a NEW account each run (fresh owner key, appended to .env)
//
// Resumable: state (addresses + tx hashes, no secrets) lives in test/live/out/state.json.
import "dotenv/config";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  Blox,
  BloxReader,
  BusinessFactoryAbi,
  CHAIN,
  InnerFailedError,
  NOTSLACK,
  OpenUSDAbi,
  TOKENS,
  TTL,
  buildInitConfig,
  businessId,
  createBusinessCall,
  defaultPolicy,
  formatReport,
  localSigner,
  mintAccount,
  planGuardConfig,
  planRoleConfig,
  readBack,
  requestId,
  vaultCall,
  type Org,
  type Wallet,
} from "../../src/index.ts";

const ENV = new URL("../../.env", import.meta.url);
const OUT = new URL("./out/", import.meta.url);
const STATE = new URL("./out/state.json", import.meta.url);
const load = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
const save = (p: Record<string, unknown>) => {
  if (!existsSync(OUT)) mkdirSync(OUT);
  writeFileSync(STATE, JSON.stringify({ ...load(), ...p }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
};
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);

// ---------------------------------------------------------------- wallets
const client = createPublicClient({ chain: CHAIN, transport: http(process.env.RPC_URL) });
function key(name: string): Hex {
  const k = `LIVE_${name}_PK`;
  if (!process.env[k]) {
    process.env[k] = generatePrivateKey();
    appendFileSync(ENV, `${k}=${process.env[k]}\n`); // test-only keys, gitignored
  }
  return process.env[k] as Hex;
}
const wallet = (pk: Hex): Wallet => createWalletClient({ account: privateKeyToAccount(pk), chain: CHAIN, transport: http(process.env.RPC_URL) }) as Wallet;
const need = (k: string) => (process.env[k] as Hex) ?? (() => { throw new Error(`${k} missing in packages/blox/.env`); })();

const funder = wallet(need("FUNDER_PK"));
const broadcaster = wallet(need("BROADCASTER_PK"));
const K = {
  owner: key("OWNER"), // Arjun
  requester: key("REQUESTER"), // Sarah
  approver: key("APPROVER"), // Priya
  agent: key("AGENT"), // Invoice Bot
  guardian: key("GUARDIAN"), // Meera: recovery + guardian
  vetoer: key("VETOER"), // Dev
};
const owner = wallet(K.owner);
const requester = wallet(K.requester);
const signer = Object.fromEntries(Object.entries(K).map(([k, v]) => [k, localSigner(v)])) as Record<keyof typeof K, ReturnType<typeof localSigner>>;
const supplier = privateKeyToAccount(key("SUPPLIER")).address;

const org: Org = {
  owner: signer.owner.address,
  broadcasters: [broadcaster.account.address],
  recovery: signer.guardian.address,
  requesters: [signer.requester.address],
  fastApprovers: [signer.approver.address],
  agents: [signer.agent.address],
  vetoers: [signer.requester.address, signer.vetoer.address, signer.approver.address],
  guardians: [signer.guardian.address],
};

async function drip(to: Address, eth: string) {
  if ((await client.getBalance({ address: to })) >= parseEther(eth) / 2n) return;
  const hash = await funder.sendTransaction({ to, value: parseEther(eth) });
  await client.waitForTransactionReceipt({ hash });
  log(`drip ${eth} ETH → ${to}`);
}

// ---------------------------------------------------------------- step 3: mint 0xGov (owner pays, dripped)
let st = load();
if (st.owner && st.owner !== org.owner) throw new Error("state.json belongs to another owner key; delete test/live/out to start over");
save({ owner: org.owner, org });
await drip(org.owner, "0.001");
await drip(requester.account.address, "0.0003");

let gov = st.gov as Address | undefined;
if (!gov) {
  log("step 3 · mint Bloxchain account (owner sends ~16.2M gas)");
  const m = await mintAccount(client, owner, { broadcaster: broadcaster.account.address, recovery: org.recovery });
  gov = m.gov;
  save({ gov, mintTx: m.hash, mintGas: m.gasUsed });
  log(`  0xGov ${gov} gas ${m.gasUsed}`);
}
const blox = new Blox(client, gov);
const reader = new BloxReader(client, gov, org.owner);
const vault = (await client.readContract({ address: NOTSLACK.BusinessFactory, abi: BusinessFactoryAbi, functionName: "predictVault", args: [gov] })) as Address;
save({ predictedVault: vault });

// ---------------------------------------------------------------- steps 4 + 7: config batches (owner signs, relayer submits)
async function applyBatches(step: string, batches: Awaited<ReturnType<typeof planGuardConfig>>) {
  log(`${step}: ${batches.length} batch(es), ${batches.reduce((n, b) => n + b.actions.length, 0)} actions`);
  const gas: bigint[] = [];
  for (const [i, b] of batches.entries()) {
    const prepared = await blox.prepareBatch(org.owner, b); // portal shows b.actions[].label for review
    const signed = await blox.sign(prepared, signer.owner); // passkey tap in production
    const s = await blox.submitBatch(broadcaster, b.kind, signed);
    gas.push(s.gasUsed);
    log(`  ${b.kind} batch ${i + 1}: ${b.actions.length} actions, inner budget ${b.gasLimit}, gasUsed ${s.gasUsed}, inner ${s.outcomes.map((o) => o.statusName).join(",")}`);
  }
  return gas;
}
save({ guardGas: await applyBatches("step 4 · guard config", await planGuardConfig(reader, { factory: NOTSLACK.BusinessFactory, vault })) });
save({ roleGas: await applyBatches("step 7 · role config", await planRoleConfig(reader, org)) });

// ---------------------------------------------------------------- step 8: createBusiness through 0xGov
const cfg = buildInitConfig({
  suppliers: [supplier],
  // testnet-sized limits: OpenUSD/USDC fastCap 5, ETH fastCap 0.002
  policies: { USDC: defaultPolicy("USDC", 0.01), OpenUSD: defaultPolicy("OpenUSD", 0.01), ETH: defaultPolicy("ETH", 0.01) },
});
const code = await client.getCode({ address: vault });
if (!code || code === "0x") {
  log("step 8 · createBusiness through 0xGov (owner one-sig, relayer submits)");
  const m = await blox.signOneSig(signer.owner, createBusinessCall(NOTSLACK.BusinessFactory, businessId(`p4-live-${gov.slice(2, 10)}`), cfg));
  const s = await blox.submitOneSig(broadcaster, m);
  save({ createBusinessTx: s.hash, createBusinessGas: s.gasUsed });
  log(`  vault ${vault} gas ${s.gasUsed} inner ${s.outcomes.map((o) => o.statusName)}`);
}

// ---------------------------------------------------------------- step 9: read back (the exit gate)
log("step 9 · readBack");
const report = await readBack(client, { gov, vault, factory: NOTSLACK.BusinessFactory, org });
console.log(formatReport(report));
save({ readBackOk: report.ok, readBackFailed: report.failed });
if (!report.ok) {
  log(`❌ readBack failed: ${report.failed.length} check(s)`);
  process.exit(1);
}
log(`✅ readBack passed (${report.checks.length} checks)`);

// ---------------------------------------------------------------- smoke: SIGNED pay + decoded FAILED
const ousd = (a: Address) => client.readContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
if ((await ousd(vault)) < 10_000_000n) {
  await client.waitForTransactionReceipt({
    hash: await funder.writeContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "mint", args: [vault, 100_000_000n] }),
  });
}
const now = (await client.getBlock()).timestamp;
const before = await ousd(supplier);
log("smoke · Sarah requests pay 1 OpenUSD, Priya signs, relayer submits");
const r1 = await blox.request(requester, vaultCall(vault, "pay", [requestId(`p4-pay-${Date.now()}`), TOKENS.OpenUSD, supplier, 1_000_000n, requestId("INV-1"), now + 3600n]));
const a1 = await blox.submitApprove(broadcaster, await blox.signApprove(signer.approver, r1.txId));
const got = (await ousd(supplier)) - before;
log(`  txId ${r1.txId} → ${a1.outcomes.map((o) => o.statusName)}; supplier +${got}`);
if (got !== 1_000_000n) throw new Error("supplier did not receive 1 OpenUSD");

log("smoke · pay 6 OpenUSD (> fastCap 5) → inner FAILED, decoded");
const r2 = await blox.request(requester, vaultCall(vault, "pay", [requestId(`p4-pay-big-${Date.now()}`), TOKENS.OpenUSD, supplier, 6_000_000n, requestId("INV-2"), now + 3600n]));
let decoded = "";
try {
  await blox.submitApprove(broadcaster, await blox.signApprove(signer.approver, r2.txId));
} catch (e) {
  if (!(e instanceof InnerFailedError)) throw e;
  decoded = e.errorName;
}
log(`  txId ${r2.txId} → FAILED ${decoded}`);
if (decoded !== "AboveFastCap") throw new Error(`expected AboveFastCap, got "${decoded}"`);

log("smoke · agent tries a one-sig pause (not its role) → refused before broadcast");
let refused = false;
try {
  await blox.submitOneSig(broadcaster, await blox.signOneSig(signer.agent, vaultCall(vault, "pause", []), TTL.agent));
} catch {
  refused = true;
}
if (!refused) throw new Error("agent was able to pause");
log("  refused ✅");

save({ smoke: { payTxId: r1.txId, failedTxId: r2.txId, failedReason: decoded, agentPauseRefused: refused } });
log(`done · https://bloxchain.app/workspace/${CHAIN.id}/${gov}`);
