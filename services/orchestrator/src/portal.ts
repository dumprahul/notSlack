// The owner portal (main/) behind Privy login. The portal's server verifies the Privy access token and calls us
// with { kind: "privy", userId, email } plus, for owner actions, the user's JWT and embedded wallet:
//
//   session        → who you are and every business you can open (owner or member)
//   onboard        → the wizard's config → a live treasury (mint 0xGov, guard + role batches, createBusiness,
//                    read back), run in the background; onboardStatus polls it
//   requests/team/activity → the portal's tables
//   owner*         → owner changes signed server-side by the owner's Privy embedded wallet, authorised by
//                    their JWT (Privy exchanges it for the user's signing key; no key ever reaches us)
//   faucet         → testnet only: test OpenUSD + a little ETH into the vault
//
// Team members and agents get app-owned Privy server wallets, signed for by the Signer service.
import { randomBytes } from "node:crypto";
import { createWalletClient, erc20Abi, getAddress, http, parseEther, parseUnits, type Address, type Hex, type LocalAccount } from "viem";
import { createViemAccount } from "@privy-io/node/viem";
import {
  CHAIN,
  DECIMALS,
  NOTSLACK,
  OpenUSDAbi,
  POOLS,
  TOKENS,
  formatTimeLock,
  onboardBusiness,
  predictGov,
  type BusinessSetup,
  type OnboardState,
  type Org,
  type ReadClient,
  type TokenPolicy,
  type TokenSymbol,
  type UnsignedTx,
  type Wallet,
} from "@notslack/blox";
import * as db from "@notslack/db";
import type { PrivyBackend } from "@notslack/signer";
import { Rejected } from "./errors.ts";
import { describe, type Actor, type Orchestrator } from "./orchestrator.ts";
import { fromUnits } from "./amounts.ts";

/** The signed-in Privy user, as the portal's server verified it. */
export interface PortalUser {
  userId: string;
  email?: string;
  /** The user's Privy embedded wallet (the owner's key). */
  wallet?: { id: string; address: Address };
  /** The user's Privy access token: authorises server-side signing with their embedded wallet. */
  jwt?: string;
}

export interface PortalDeps {
  sql: db.Sql;
  client: ReadClient;
  rpcUrl?: string;
  orchestrator: Orchestrator;
  privy: PrivyBackend;
  /** Submits the owner's signed config batches; must be the address the Relayer broadcasts from. */
  broadcaster: Wallet;
  /** Testnet: pays gas for new wallets and mints test OpenUSD. */
  funder?: Wallet;
}

// ------------------------------------------------------------ the wizard's config (main/app/lib/treasury-data.ts)
type Token = TokenSymbol;
const POLICY_FIELDS = ["fastCap", "dailyLimit", "agentCap", "agentDailyLimit", "autoCap", "autoDailyLimit", "swapCap", "dailySwapLimit", "agentSwapCap", "agentDailySwapLimit"] as const;
export type PolicyUnits = { enabled: boolean } & Record<(typeof POLICY_FIELDS)[number], number | string>;
export interface PortalMember {
  name: string;
  email: string;
  roles: string[];
}
export interface PortalAgent {
  name: string;
  type: "worker" | "watchdog";
  canRequest?: boolean;
  canAutoPay?: boolean;
  canSwap?: boolean;
}
export interface PortalConfig {
  name: string;
  slug: string;
  timeLockSec: number;
  tokens: Record<Token, PolicyUnits>;
  suppliers: { name: string; address: string; autoPay: boolean; monthlyCap?: number; token?: Token }[];
  autoPayEnabled: boolean;
  pools: Record<string, { staff: boolean; agent: boolean }>;
  maxSlippageBps: number;
  maxAgentSwapsPerDay: number;
  members: PortalMember[];
  agents: PortalAgent[];
  /** Email of the member who holds recovery (default: the first guardian). */
  recovery?: string;
}

const POOL_BY_PAIR: Record<string, keyof typeof POOLS> = { "ETH / USDC": "ETH_USDC", "ETH / OpenUSD": "ETH_OpenUSD", "USDC / OpenUSD": "USDC_OpenUSD" };
const units = (t: Token, v: number | string) => parseUnits(String(v), DECIMALS[t]);
export function policyFromUnits(t: Token, p: PolicyUnits): TokenPolicy {
  const out = { enabled: !!p.enabled } as Record<string, unknown>;
  for (const f of POLICY_FIELDS) out[f] = units(t, p[f]);
  return out as unknown as TokenPolicy;
}
export function policyToUnits(t: Token, p: TokenPolicy): PolicyUnits {
  const out = { enabled: p.enabled } as Record<string, unknown>;
  for (const f of POLICY_FIELDS) out[f] = Number(fromUnits(t, (p as unknown as Record<string, bigint>)[f]!).replace(/,/g, ""));
  return out as PolicyUnits;
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STAFF_ROLES = new Set(["REQUESTER", "FAST_APPROVER", "VETOER", "GUARDIAN"]);

/** Checks the wizard's config the way the chain will, before anything is minted. Pure. */
export function checkConfig(c: PortalConfig): string[] {
  const errs: string[] = [];
  if (!c.name?.trim()) errs.push("business name is empty");
  if (!SLUG.test(c.slug ?? "")) errs.push("slug: 3-32 chars, lowercase letters, digits and dashes");
  if (!(c.timeLockSec >= 86_400 && c.timeLockSec <= 7_776_000)) errs.push("time lock must be 1 to 90 days");
  for (const t of Object.keys(TOKENS) as Token[]) {
    const p = c.tokens?.[t];
    if (!p) continue;
    for (const f of POLICY_FIELDS) if (!(Number(p[f]) >= 0)) errs.push(`${t} ${f} must be a number ≥ 0`);
    if (Number(p.fastCap) > Number(p.dailyLimit)) errs.push(`${t}: one payment can't exceed the daily limit`);
  }
  for (const s of c.suppliers ?? []) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(s.address)) errs.push(`supplier ${s.name}: needs a full 0x address`);
    if (s.autoPay && !(Number(s.monthlyCap) > 0 && s.token)) errs.push(`supplier ${s.name}: auto-pay needs a token and a monthly cap`);
  }
  const emails = new Set<string>();
  for (const m of c.members ?? []) {
    if (!EMAIL.test(m.email ?? "")) errs.push(`member ${m.name}: needs an email to sign in with`);
    if (emails.has(m.email?.toLowerCase())) errs.push(`${m.email} is listed twice`);
    emails.add(m.email?.toLowerCase());
    const bad = m.roles.filter((r) => !STAFF_ROLES.has(r));
    if (bad.length) errs.push(`member ${m.name}: unknown role ${bad.join(", ")}`);
  }
  const has = (r: string) => (c.members ?? []).some((m) => m.roles.includes(r));
  if (!has("REQUESTER")) errs.push("add at least one requester");
  if (!has("FAST_APPROVER")) errs.push("add at least one approver");
  if (!has("GUARDIAN") && !(c.agents ?? []).some((a) => a.type === "watchdog")) errs.push("add at least one guardian (a person or the Risk Agent)");
  if ((c.members ?? []).filter((m) => m.roles.includes("FAST_APPROVER")).length > 5) errs.push("at most 5 approvers");
  if ((c.members ?? []).filter((m) => m.roles.includes("GUARDIAN")).length + (c.agents ?? []).filter((a) => a.type === "watchdog").length > 3) errs.push("at most 3 guardians");
  if (!(c.maxSlippageBps >= 0 && c.maxSlippageBps <= 1000)) errs.push("max slippage must be 0-1000 bps");
  if (!(c.maxAgentSwapsPerDay >= 0 && c.maxAgentSwapsPerDay <= 255)) errs.push("agent swaps per day must be 0-255");
  return errs;
}

export function setupFromConfig(c: PortalConfig): BusinessSetup {
  const tokens = (Object.keys(TOKENS) as Token[]).filter((t) => c.tokens?.[t]);
  return {
    tokens,
    policies: Object.fromEntries(tokens.map((t) => [t, policyFromUnits(t, c.tokens[t])])),
    suppliers: c.suppliers.map((s) => getAddress(s.address)),
    autoPayEnabled: c.autoPayEnabled,
    autoPay: c.suppliers.filter((s) => s.autoPay && s.token).map((s) => ({ supplier: getAddress(s.address), token: s.token!, monthlyCap: units(s.token!, s.monthlyCap!) })),
    pools: Object.entries(c.pools ?? {})
      .filter(([pair]) => POOL_BY_PAIR[pair])
      .map(([pair, v]) => ({ key: POOLS[POOL_BY_PAIR[pair]!], staff: !!v.staff, agent: !!v.agent })),
    maxSlippageBps: c.maxSlippageBps,
    maxAgentSwapsPerDay: c.maxAgentSwapsPerDay,
  };
}

// ------------------------------------------------------------ the portal
export function createPortal(deps: PortalDeps) {
  const { sql, client, orchestrator: o } = deps;
  const transport = http(deps.rpcUrl);
  /** Agent API keys from the last onboarding, handed to the owner once. Never stored: only their hashes are. */
  const freshKeys = new Map<string, { name: string; apiKey: string }[]>();
  const running = new Set<string>();

  const asPrivy = (u: PortalUser, businessId: string): Actor => ({ kind: "privy", businessId, userId: u.userId, email: u.email });

  /** The owner's embedded wallet as a viem account: signing happens in Privy, authorised by the user's JWT. */
  function ownerAccount(u: PortalUser): LocalAccount {
    if (!u.wallet || !u.jwt) throw new Rejected("NoWallet", "sign in again: your wallet session is missing");
    return createViemAccount(deps.privy.privy, { walletId: u.wallet.id, address: u.wallet.address, authorizationContext: { user_jwts: [u.jwt] } }) as unknown as LocalAccount;
  }
  const walletOf = (account: LocalAccount) => createWalletClient({ account, chain: CHAIN, transport }) as unknown as Wallet;

  async function fund(to: Address, eth: string) {
    if (!deps.funder) return;
    if ((await client.getBalance({ address: to })) >= parseEther(eth) / 2n) return;
    await client.waitForTransactionReceipt({ hash: await deps.funder.sendTransaction({ to, value: parseEther(eth) }) });
  }

  async function ownedBusiness(u: PortalUser, businessId: string) {
    const b = await db.businessById(sql, businessId);
    if (!b || b.owner_privy_user_id !== u.userId) throw new Rejected("NotOwner", "only the owner of this business");
    return b;
  }

  // ---------------------------------------------------------- session
  async function session(u: PortalUser) {
    const memberships = await db.businessesForPrivyUser(sql, u.userId, u.email);
    for (const m of memberships) if (m.principal) await db.linkMemberPrivy(sql, m.principal.id, u.userId);
    return {
      user: { id: u.userId, email: u.email ?? null, wallet: u.wallet?.address ?? null },
      businesses: memberships.map((m) => ({
        id: m.business.id,
        slug: m.business.slug,
        name: m.business.name ?? m.business.slug,
        role: m.role,
        roles: m.role === "owner" ? ["OWNER"] : (m.principal?.roles ?? []),
        live: !!m.business.vault && !["running", "failed"].includes(m.business.onboarding?.status ?? ""),
        gov: m.business.gov_account,
        vault: m.business.vault,
        onboarding: m.business.onboarding?.status ?? (m.business.vault ? "done" : "draft"),
      })),
    };
  }

  // ---------------------------------------------------------- onboarding
  /** Starts (or resumes) onboarding for the signed-in owner. Returns at once; poll onboardStatus. */
  async function onboard(u: PortalUser, c: PortalConfig, opts: { update?: string } = {}) {
    if (!u.wallet || !u.jwt) throw new Rejected("NoWallet", "your Privy wallet isn't ready yet: reload and try again");
    const errs = checkConfig(c);
    if (errs.length) throw new Rejected("BadConfig", errs.join("; "));
    const b = opts.update
      ? await ownedBusiness(u, opts.update)
      : await db.createPortalBusiness(sql, { slug: c.slug, name: c.name.trim(), ownerWallet: u.wallet.address, ownerPrivyUserId: u.userId, factory: NOTSLACK.BusinessFactory });
    if (!b) throw new Rejected("SlugTaken", `"${c.slug}" is taken`);
    if (b.owner_wallet.toLowerCase() !== u.wallet.address.toLowerCase()) throw new Rejected("WrongWallet", "this business was started with another wallet");
    if (b.vault && b.onboarding?.status === "done" && !opts.update) throw new Rejected("AlreadyLive", "this business is already live");
    if (running.has(b.id)) return { businessId: b.id, status: "running" };
    running.add(b.id);
    await db.setOnboarding(sql, b.id, { status: "running", error: "", readBack: undefined, setup: c as unknown as Record<string, unknown>, startedAt: new Date().toISOString() } as db.Onboarding, "onboarding started");
    void runOnboarding(b, u, c)
      .catch(async (e) => {
        console.error(`onboarding ${b.slug} failed:`, (e as Error).message);
        await db.setOnboarding(sql, b.id, { status: "failed", error: (e as Error).message.slice(0, 500) }, `failed: ${(e as Error).message.slice(0, 200)}`);
      })
      .finally(() => running.delete(b.id));
    return { businessId: b.id, status: "running" };
  }

  async function runOnboarding(b: db.Business, u: PortalUser, c: PortalConfig) {
    const line = (l: string, patch: db.Onboarding = {}) => db.setOnboarding(sql, b.id, patch, l);
    const saved = ((await db.businessById(sql, b.id))?.onboarding?.state ?? {}) as OnboardState & { index?: string; wallets?: Record<string, { ref: string; address: Address }> };
    const state: typeof saved = { ...saved, wallets: { ...(saved.wallets ?? {}) } };
    const persist = () => db.setOnboarding(sql, b.id, { state: state as unknown as Record<string, unknown> });

    const account = ownerAccount(u);
    const owner = account.address;

    // 1. wallets: an app-owned Privy server wallet per member and agent (the Signer signs with them)
    await line("step 1 · team wallets", { step: 1 });
    const walletFor = async (key: string, label: string) => {
      if (!state.wallets![key]) {
        const w = await deps.privy.createWallet(`notslack ${c.slug} ${label}`.slice(0, 60));
        state.wallets![key] = { ref: w.ref, address: w.address };
        await persist();
        await line(`  ${label} → ${w.address}`);
      }
      return state.wallets![key]!;
    };
    type W = { ref: string; address: Address };
    const members: (PortalMember & { w: W })[] = [];
    for (const m of c.members) members.push({ ...m, email: m.email.toLowerCase(), w: await walletFor(`m:${m.email.toLowerCase()}`, m.name) });
    const agents: (PortalAgent & { w: W })[] = [];
    for (const a of c.agents) agents.push({ ...a, w: await walletFor(`a:${a.name}`, a.name) });

    const addr = (pred: (m: (typeof members)[number]) => boolean) => members.filter(pred).map((m) => m.w.address);
    const workers = agents.filter((a) => a.type === "worker");
    const watchdogs = agents.filter((a) => a.type === "watchdog");
    const guardians = [...addr((m) => m.roles.includes("GUARDIAN")), ...watchdogs.map((a) => a.w.address)];
    const recovery = members.find((m) => m.email === c.recovery?.toLowerCase())?.w.address ?? guardians[0]!;
    const org: Org = {
      owner,
      broadcasters: [deps.broadcaster.account.address],
      recovery,
      requesters: addr((m) => m.roles.includes("REQUESTER")),
      fastApprovers: addr((m) => m.roles.includes("FAST_APPROVER")),
      agents: workers.map((a) => a.w.address),
      vetoers: [...addr((m) => m.roles.includes("VETOER")), ...watchdogs.map((a) => a.w.address)],
      guardians,
    };

    // 2. gas: the owner mints the account; requesters send their own request txs
    await line("step 2 · gas for the owner and requesters", { step: 2 });
    await fund(owner, "0.003");
    for (const a of org.requesters) await fund(a, "0.001");

    // 3-9. mint, guard + role batches, createBusiness, read back (resumable)
    if (state.index === undefined) {
      let i = 0n;
      while (i < 32n) {
        const code = await client.getCode({ address: await predictGov(client, owner, i) });
        if (!code || code === "0x") break;
        i++;
      }
      state.index = i.toString();
      await persist();
    }
    const done = await onboardBusiness({
      client,
      ownerWallet: walletOf(account),
      ownerSigner: { address: owner, signDigest: (hash: Hex) => account.sign!({ hash }) },
      broadcaster: deps.broadcaster,
      org,
      slug: c.slug,
      index: BigInt(state.index),
      timeLockSec: BigInt(c.timeLockSec),
      setup: setupFromConfig(c),
      state,
      save: (s) => {
        Object.assign(state, s);
        void persist();
      },
      log: (...a: unknown[]) => void line(a.map(String).join(" "), { step: stepOf(String(a[0])) }),
    });
    await db.setBusinessChain(sql, b.id, done.gov, done.vault);

    // DB: who is who (members sign in by email), agents with fresh API keys, suppliers
    for (const m of members) await db.upsertPortalMember(sql, { businessId: b.id, email: m.email, displayName: m.name, signerRef: m.w.ref, address: m.w.address, roles: m.roles });
    const keys: { name: string; apiKey: string }[] = [];
    const existing = new Set((await db.listTeam(sql, b.id)).filter((t) => t.kind === "agent" && t.status === "active").map((t) => t.name));
    for (const a of agents) {
      // A new agent gets an API key (shown once); a re-run keeps the keys agents already have.
      const apiKey = existing.has(a.name) ? undefined : `nsk_${randomBytes(24).toString("hex")}`;
      if (apiKey) keys.push({ name: a.name, apiKey });
      const roles = a.type === "watchdog" ? ["VETOER", "GUARDIAN"] : ["AI_AGENT"];
      await db.upsertAgent(sql, { businessId: b.id, name: a.name, signerRef: a.w.ref, address: a.w.address, roles, apiKeyHash: apiKey ? db.hashApiKey(apiKey) : undefined });
    }
    freshKeys.set(b.id, keys);
    for (const s of c.suppliers) await db.upsertSupplier(sql, { businessId: b.id, name: s.name, address: s.address, autoPay: s.autoPay });
    await db.audit(sql, { businessId: b.id, actor: "owner", action: "business.onboarded", source: "portal", payload: { gov: done.gov, vault: done.vault, checks: done.report.checks.length, ok: done.report.ok } });

    const readBack = { ok: done.report.ok, checks: done.report.checks, failed: done.report.failed };
    await line(`read back: ${done.report.checks.length - done.report.failed.length}/${done.report.checks.length} checks ok`, {
      status: done.report.ok ? "done" : "failed",
      step: 9,
      readBack: readBack as unknown as db.Onboarding["readBack"],
      error: done.report.ok ? "" : `${done.report.failed.length} read-back checks failed`,
      finishedAt: new Date().toISOString(),
    });
  }

  const stepOf = (l: string) => {
    const m = /^step (\d)/.exec(l);
    if (m) return Number(m[1]);
    if (l.startsWith("step 4") || l.startsWith("guard")) return 4;
    if (l.startsWith("role")) return 7;
    return undefined;
  };

  async function onboardStatus(u: PortalUser, businessId: string, takeKeys = true) {
    const b = await ownedBusiness(u, businessId);
    const keys = takeKeys && b.onboarding?.status === "done" ? freshKeys.get(b.id) : undefined;
    if (keys) freshKeys.delete(b.id);
    return { businessId: b.id, slug: b.slug, gov: b.gov_account, vault: b.vault, running: running.has(b.id), ...b.onboarding, agentKeys: keys };
  }

  // ---------------------------------------------------------- tables
  async function requests(u: PortalUser, businessId: string) {
    const ctx = await o.resolve(asPrivy(u, businessId));
    const team = await db.listTeam(sql, businessId);
    const nameOf = (a: string) => team.find((t) => t.address.toLowerCase() === a.toLowerCase())?.name ?? (a.toLowerCase() === ctx.business.owner_wallet.toLowerCase() ? "Owner" : a);
    return (await db.listRequests(sql, ctx.business.id)).map((r) => ({ ...describe(r), requester: nameOf(r.requester), token: r.token, createdAt: r.created_at.toISOString(), deadline: r.deadline?.toISOString(), details: r.details }));
  }

  async function team(u: PortalUser, businessId: string) {
    const ctx = await o.resolve(asPrivy(u, businessId));
    return {
      owner: { name: "Owner", address: ctx.business.owner_wallet },
      members: (await db.listTeam(sql, ctx.business.id)).map((t) => ({ kind: t.kind, id: t.id, name: t.name, email: t.email, address: t.address, roles: t.roles, status: t.status, wallet: t.signer_ref.split(":")[0] })),
    };
  }

  async function activity(u: PortalUser, businessId: string) {
    const ctx = await o.resolve(asPrivy(u, businessId));
    return (await db.auditTrail(sql, ctx.business.id, 100)).map((e) => ({ at: (e.at as Date).toISOString(), actor: e.actor as string, action: e.action as string, source: e.source as string }));
  }

  /** The vault's current per-token policies in whole units (Settings shows and edits these). */
  async function policies(u: PortalUser, businessId: string) {
    const ctx = await o.resolve(asPrivy(u, businessId));
    const { vaultReader } = await import("./vault.ts");
    const r = vaultReader(client, ctx.vault);
    const out: Partial<Record<Token, PolicyUnits>> = {};
    for (const t of Object.keys(TOKENS) as Token[]) out[t] = policyToUnits(t, await r.policy(t));
    return out;
  }

  // ---------------------------------------------------------- owner actions, signed by the owner's embedded wallet
  async function ownerSend(u: PortalUser, tx: UnsignedTx) {
    const account = ownerAccount(u);
    await fund(account.address, "0.002");
    const hash = await walletOf(account).sendTransaction({ to: tx.to, data: tx.data, value: tx.value, gas: tx.gas } as any);
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Rejected("TxReverted", `transaction ${hash} reverted`);
    return hash;
  }

  async function ownerChange(u: PortalUser, businessId: string, i: { op: "setTokenPolicy"; token: Token; policy: PolicyUnits; reason?: string } | { op: "unpause"; reason?: string } | { op: "setRecipient"; address: string; ok: boolean; name?: string; reason?: string } | { op: "setSwapParams"; maxSlippageBps: number; maxAgentSwapsPerDay: number; reason?: string }) {
    const b = await ownedBusiness(u, businessId);
    const actor = asPrivy(u, b.id);
    const made =
      i.op === "setTokenPolicy"
        ? await o.ownerRequest(actor, "setTokenPolicy", [TOKENS[i.token], policyFromUnits(i.token, i.policy)] as any, i.reason)
        : i.op === "setRecipient"
          ? await o.ownerRequest(actor, "setRecipient", [getAddress(i.address), i.ok] as any, i.reason)
          : i.op === "setSwapParams"
            ? await o.ownerRequest(actor, "setSwapParams", [i.maxSlippageBps, i.maxAgentSwapsPerDay] as any, i.reason)
            : await o.ownerRequest(actor, "unpause", [] as any, i.reason);
    if (i.op === "setRecipient" && i.name) await db.setRequestDetails(sql, made.request.id, { details: { supplierName: i.name, supplierAddress: getAddress(i.address), allow: i.ok } });
    const hash = await ownerSend(u, made.tx);
    const row = await o.trackOwnerTx(actor, made.request.id, hash);
    return { request: describe(row), hash, next: `pending: the team can veto until ${row.release_at?.toISOString()}, then you apply it` };
  }

  async function ownerRelease(u: PortalUser, businessId: string, requestId: string) {
    const b = await ownedBusiness(u, businessId);
    const hash = await ownerSend(u, await o.releaseTx(asPrivy(u, b.id), requestId));
    // A released supplier allow-list change: the name the owner gave it goes into the supplier table.
    const req = await db.requestById(sql, requestId);
    const d = (req?.details ?? {}) as { supplierName?: string; supplierAddress?: string; allow?: boolean };
    if (req?.fn === "setRecipient" && d.supplierName && d.supplierAddress && d.allow) await db.upsertSupplier(sql, { businessId: b.id, name: d.supplierName, address: d.supplierAddress });
    return { hash, next: "released: the Indexer marks the outcome" };
  }

  async function ownerCancel(u: PortalUser, businessId: string, requestId: string) {
    const b = await ownedBusiness(u, businessId);
    const hash = await ownerSend(u, await o.ownerCancelTx(asPrivy(u, b.id), requestId));
    return { hash, next: "cancelled" };
  }

  async function ownerTimeLock(u: PortalUser, businessId: string, seconds: bigint, reason?: string) {
    const b = await ownedBusiness(u, businessId);
    const actor = asPrivy(u, b.id);
    const change = await o.timeLockChange(actor, seconds, reason);
    const signature = await ownerAccount(u).sign!({ hash: change.digest as Hex });
    const done = await o.timeLockSubmit(actor, change.request.id, signature);
    return { request: describe(done.request), next: `${done.next} (${formatTimeLock(seconds)})` };
  }

  // ---------------------------------------------------------- team after launch
  /**
   * Add people or agents, or change roles: the saved wizard config with a new team, through the same resumable
   * onboarding. The role planner diffs against chain, so only the missing grants are signed (owner's wallet).
   */
  async function updateTeam(u: PortalUser, businessId: string, team: { members: PortalMember[]; agents: PortalAgent[] }) {
    const b = await ownedBusiness(u, businessId);
    const setup = b.onboarding?.setup as unknown as PortalConfig | undefined;
    if (!b.vault || !setup) throw new Rejected("NoSetup", "this business wasn't set up from the portal");
    return onboard(u, { ...setup, members: team.members, agents: team.agents }, { update: b.id });
  }

  /** Revoke a member or agent: they can't act through notSlack any more (agent API key deleted at once). */
  async function revoke(u: PortalUser, businessId: string, kind: "member" | "agent", id: string) {
    const b = await ownedBusiness(u, businessId);
    const row = (await db.listTeam(sql, b.id)).find((t) => t.kind === kind && t.id === id);
    if (!row) throw new Rejected("UnknownMember", "no such member");
    await db.revokePrincipal(sql, kind, id);
    await db.audit(sql, { businessId: b.id, actor: "owner", action: `${kind}.revoked`, source: "portal", payload: { id, name: row.name, address: row.address } });
    return { next: `${row.name} can no longer act through notSlack. Their on-chain role stays until you remove it.` };
  }

  /** New API key for an agent (the old one stops working). Shown once. */
  async function rotateAgentKey(u: PortalUser, businessId: string, id: string) {
    const b = await ownedBusiness(u, businessId);
    const row = (await db.listTeam(sql, b.id)).find((t) => t.kind === "agent" && t.id === id && t.status === "active");
    if (!row) throw new Rejected("UnknownAgent", "no such active agent");
    const apiKey = `nsk_${randomBytes(24).toString("hex")}`;
    await db.upsertAgent(sql, { businessId: b.id, name: row.name, signerRef: row.signer_ref, address: row.address, roles: row.roles, apiKeyHash: db.hashApiKey(apiKey) });
    await db.audit(sql, { businessId: b.id, actor: "owner", action: "agent.key.rotated", source: "portal", payload: { id, name: row.name } });
    return { name: row.name, apiKey };
  }

  // ---------------------------------------------------------- testnet faucet
  async function faucet(u: PortalUser, businessId: string) {
    if (!deps.funder) throw new Rejected("NoFaucet", "no testnet faucet configured");
    const b = await ownedBusiness(u, businessId);
    if (!b.vault) throw new Rejected("NoBusiness", "not live yet");
    const vault = b.vault as Address;
    const ousd = await client.readContract({ address: TOKENS.OpenUSD, abi: erc20Abi, functionName: "balanceOf", args: [vault] });
    if (ousd < 2_000_000_000n)
      await client.waitForTransactionReceipt({ hash: await deps.funder.writeContract({ address: TOKENS.OpenUSD, abi: OpenUSDAbi, functionName: "mint", args: [vault, 1_000_000_000n] } as any) });
    await fund(vault, "0.004");
    await db.audit(sql, { businessId: b.id, actor: "owner", action: "vault.faucet", source: "portal", payload: { openUSD: "1000", eth: "0.004" } });
    return { ok: true, next: "added 1,000 test OpenUSD and 0.004 ETH to the vault" };
  }

  return { session, onboard: (u: PortalUser, c: PortalConfig) => onboard(u, c), updateTeam, revoke, rotateAgentKey, onboardStatus, requests, team, activity, policies, ownerChange, ownerRelease, ownerCancel, ownerTimeLock, faucet, asPrivy };
}
export type Portal = ReturnType<typeof createPortal>;
