// @notslack/db — typed queries over the §13.4 schema.
// Addresses are stored lowercase; amounts are numeric(78,0) and come back as bigint.
import { createHash, randomInt } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";

export type Sql = postgres.Sql<{ bigint: bigint }>;

export function connect(url = process.env.DATABASE_URL ?? "postgres://localhost/notslack_dev"): Sql {
  return postgres(url, {
    onnotice: () => {},
    types: {
      // numeric(78,0) ↔ bigint
      bigint: { to: 1700, from: [20, 1700], serialize: (x: bigint) => x.toString(), parse: (x: string) => BigInt(x) },
    },
  }) as unknown as Sql;
}

// ---------------------------------------------------------------- migrations
const MIGRATIONS = new URL("../migrations/", import.meta.url);
export async function migrate(sql: Sql): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(new URL(file, MIGRATIONS), "utf8"));
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`;
    });
    applied.push(file);
  }
  return applied;
}

// ---------------------------------------------------------------- types
export type Token = "USDC" | "OpenUSD" | "ETH";
export type RequestStatus = "NEW" | "REQUESTED" | "PENDING" | "APPROVING" | "COMPLETED" | "FAILED" | "CANCELLED" | "EXPIRED" | "ERROR";
export const OPEN_STATUSES: RequestStatus[] = ["NEW", "REQUESTED", "PENDING", "APPROVING"];

export interface Business {
  id: string;
  slug: string;
  chain_id: number;
  owner_wallet: string;
  gov_account: string | null;
  vault: string | null;
  factory: string;
  slack_team_id: string | null;
  approvals_channel: string | null;
  name: string | null;
  owner_privy_user_id: string | null;
  owner_email: string | null;
  owner_slack_user_id: string | null;
  /** Privy wallet id of the owner's embedded wallet (Slack owner actions sign through it). */
  owner_wallet_id: string | null;
  /** Own broadcaster for this business (privy:<walletId>); null = the shared notSlack relayer. */
  broadcaster_ref: string | null;
  broadcaster_address: string | null;
  onboarding: Onboarding;
}
/** Portal onboarding progress (business.onboarding). */
export interface Onboarding {
  status?: "running" | "done" | "failed";
  /** Wizard step 1-9 the run is on. */
  step?: number;
  log?: { at: string; line: string }[];
  error?: string;
  /** blox OnboardState: resumable from where it stopped. */
  state?: Record<string, unknown>;
  /** What the owner configured in the wizard (portal shape). */
  setup?: Record<string, unknown>;
  /** blox ReadBackReport: every check the portal renders as ✅/❌. */
  readBack?: { ok: boolean; checks: { group: string; name: string; ok: boolean; detail?: string }[]; failed: { group: string; name: string; ok: boolean; detail?: string }[] };
  startedAt?: string;
  finishedAt?: string;
}
export interface Principal {
  kind: "member" | "agent";
  id: string;
  business_id: string;
  name: string;
  signer_ref: string;
  address: string;
  roles: string[];
  status: "active" | "revoked";
}
export interface RequestRow {
  id: string;
  business_id: string;
  request_key: string;
  fn: string;
  token: string | null;
  amount: bigint | null;
  supplier: string | null;
  ref: string | null;
  requester: string;
  blox_tx_id: bigint | null;
  status: RequestStatus;
  release_at: Date | null;
  deadline: Date | null;
  error: string | null;
  token_out: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

const lc = (a: string) => a.toLowerCase();
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

// ---------------------------------------------------------------- business
export async function upsertBusiness(sql: Sql, b: { slug: string; ownerWallet: string; factory: string; gov?: string; vault?: string; slackTeamId?: string; approvalsChannel?: string }) {
  const [row] = await sql<Business[]>`
    INSERT INTO business (slug, owner_wallet, factory, gov_account, vault, slack_team_id, approvals_channel)
    VALUES (${b.slug}, ${lc(b.ownerWallet)}, ${lc(b.factory)}, ${b.gov ? lc(b.gov) : null}, ${b.vault ? lc(b.vault) : null},
            ${b.slackTeamId ?? null}, ${b.approvalsChannel ?? null})
    ON CONFLICT (slug) DO UPDATE SET
      gov_account = COALESCE(EXCLUDED.gov_account, business.gov_account),
      vault = COALESCE(EXCLUDED.vault, business.vault),
      slack_team_id = COALESCE(EXCLUDED.slack_team_id, business.slack_team_id),
      approvals_channel = COALESCE(EXCLUDED.approvals_channel, business.approvals_channel)
    RETURNING *`;
  return row;
}
export async function businessByGov(sql: Sql, gov: string) {
  const [row] = await sql<Business[]>`SELECT * FROM business WHERE gov_account = ${lc(gov)}`;
  return row;
}
export async function businessBySlack(sql: Sql, slackTeamId: string) {
  const [row] = await sql<Business[]>`SELECT * FROM business WHERE slack_team_id = ${slackTeamId}`;
  return row;
}
export async function businessesWithGov(sql: Sql) {
  return sql<Business[]>`SELECT * FROM business WHERE gov_account IS NOT NULL`;
}

export async function cacheTokenPolicy(sql: Sql, businessId: string, token: Token, p: Record<string, bigint | boolean>) {
  await sql`
    INSERT INTO token_policy (business_id, token, enabled, fast_cap, daily_limit, agent_cap, agent_daily_limit, auto_cap, auto_daily_limit,
                              swap_cap, daily_swap_limit, agent_swap_cap, agent_daily_swap_limit, synced_at)
    VALUES (${businessId}, ${token}, ${p.enabled as boolean}, ${p.fastCap as bigint}, ${p.dailyLimit as bigint}, ${p.agentCap as bigint},
            ${p.agentDailyLimit as bigint}, ${p.autoCap as bigint}, ${p.autoDailyLimit as bigint}, ${p.swapCap as bigint},
            ${p.dailySwapLimit as bigint}, ${p.agentSwapCap as bigint}, ${p.agentDailySwapLimit as bigint}, now())
    ON CONFLICT (business_id, token) DO UPDATE SET
      enabled = EXCLUDED.enabled, fast_cap = EXCLUDED.fast_cap, daily_limit = EXCLUDED.daily_limit, agent_cap = EXCLUDED.agent_cap,
      agent_daily_limit = EXCLUDED.agent_daily_limit, auto_cap = EXCLUDED.auto_cap, auto_daily_limit = EXCLUDED.auto_daily_limit,
      swap_cap = EXCLUDED.swap_cap, daily_swap_limit = EXCLUDED.daily_swap_limit, agent_swap_cap = EXCLUDED.agent_swap_cap,
      agent_daily_swap_limit = EXCLUDED.agent_daily_swap_limit, synced_at = now()`;
}

// ---------------------------------------------------------------- identity (Slack user / agent ↔ wallet ↔ roles ↔ business)
export async function upsertMember(sql: Sql, m: { businessId: string; slackUserId: string; displayName?: string; signerRef: string; address: string; roles: string[] }) {
  const [row] = await sql`
    INSERT INTO member (business_id, slack_user_id, display_name, signer_ref, address, roles)
    VALUES (${m.businessId}, ${m.slackUserId}, ${m.displayName ?? null}, ${m.signerRef}, ${lc(m.address)}, ${m.roles})
    ON CONFLICT (business_id, slack_user_id) DO UPDATE SET
      display_name = EXCLUDED.display_name, signer_ref = EXCLUDED.signer_ref, address = EXCLUDED.address, roles = EXCLUDED.roles, status = 'active'
    RETURNING *`;
  return row;
}
export async function upsertAgent(sql: Sql, a: { businessId: string; name: string; signerRef: string; address: string; roles: string[]; apiKeyHash?: string; authKeyRef?: string }) {
  const [row] = await sql`
    INSERT INTO agent (business_id, name, signer_ref, address, roles, api_key_hash, auth_key_ref)
    VALUES (${a.businessId}, ${a.name}, ${a.signerRef}, ${lc(a.address)}, ${a.roles}, ${a.apiKeyHash ?? null}, ${a.authKeyRef ?? null})
    ON CONFLICT (business_id, name) DO UPDATE SET
      signer_ref = EXCLUDED.signer_ref, address = EXCLUDED.address, roles = EXCLUDED.roles,
      api_key_hash = COALESCE(EXCLUDED.api_key_hash, agent.api_key_hash), auth_key_ref = COALESCE(EXCLUDED.auth_key_ref, agent.auth_key_ref),
      status = 'active'
    RETURNING *`;
  return row;
}
export const hashApiKey = (key: string) => createHash("sha256").update(key).digest("hex");

const PRINCIPALS = (sql: Sql) => sql`
  SELECT 'member' AS kind, id, business_id, COALESCE(display_name, slack_user_id, email) AS name, signer_ref, address, roles, status FROM member
  UNION ALL
  SELECT 'agent' AS kind, id, business_id, name, signer_ref, address, roles, status FROM agent`;

export async function principalBySlack(sql: Sql, businessId: string, slackUserId: string) {
  const [row] = await sql<Principal[]>`
    SELECT 'member' AS kind, id, business_id, COALESCE(display_name, slack_user_id) AS name, signer_ref, address, roles, status
    FROM member WHERE business_id = ${businessId} AND slack_user_id = ${slackUserId}`;
  return row;
}
export async function agentByApiKey(sql: Sql, apiKey: string) {
  const [row] = await sql<Principal[]>`
    SELECT 'agent' AS kind, id, business_id, name, signer_ref, address, roles, status FROM agent WHERE api_key_hash = ${hashApiKey(apiKey)}`;
  return row;
}
export async function principalByAddress(sql: Sql, businessId: string, address: string) {
  const [row] = await sql<Principal[]>`SELECT * FROM (${PRINCIPALS(sql)}) p WHERE business_id = ${businessId} AND address = ${lc(address)}`;
  return row;
}
/** Active principals holding `role` (e.g. every FAST_APPROVER to DM an approval card). */
export async function principalsWithRole(sql: Sql, businessId: string, role: string) {
  return sql<Principal[]>`SELECT * FROM (${PRINCIPALS(sql)}) p WHERE business_id = ${businessId} AND status = 'active' AND ${role} = ANY(roles)`;
}
export async function revokePrincipal(sql: Sql, kind: "member" | "agent", id: string) {
  if (kind === "member") await sql`UPDATE member SET status = 'revoked' WHERE id = ${id}`;
  else await sql`UPDATE agent SET status = 'revoked', api_key_hash = NULL WHERE id = ${id}`;
}

// ---------------------------------------------------------------- requests
export async function createRequest(
  sql: Sql,
  r: { businessId: string; requestKey: string; fn: string; requester: string; token?: string; amount?: bigint; supplier?: string; ref?: string; deadline?: Date },
) {
  const [row] = await sql<RequestRow[]>`
    INSERT INTO request (business_id, request_key, fn, requester, token, amount, supplier, ref, deadline)
    VALUES (${r.businessId}, ${r.requestKey}, ${r.fn}, ${lc(r.requester)}, ${r.token ?? null}, ${r.amount ?? null},
            ${r.supplier ? lc(r.supplier) : null}, ${r.ref ?? null}, ${r.deadline ?? null})
    RETURNING *`;
  return row;
}
export async function requestById(sql: Sql, id: string) {
  const [row] = await sql<RequestRow[]>`SELECT * FROM request WHERE id = ${id}`;
  return row;
}
export async function requestByTxId(sql: Sql, businessId: string, txId: bigint) {
  const [row] = await sql<RequestRow[]>`SELECT * FROM request WHERE business_id = ${businessId} AND blox_tx_id = ${txId}`;
  return row;
}
export async function openRequests(sql: Sql, businessId: string) {
  return sql<RequestRow[]>`SELECT * FROM request WHERE business_id = ${businessId} AND status IN ${sql(OPEN_STATUSES)} ORDER BY created_at`;
}
/** Move a request forward. Terminal statuses (COMPLETED/FAILED/CANCELLED) are never overwritten by a non-terminal one. */
export async function setRequestStatus(
  sql: Sql,
  id: string,
  status: RequestStatus,
  extra: { bloxTxId?: bigint; releaseAt?: Date; error?: string | null } = {},
) {
  const [row] = await sql<RequestRow[]>`
    UPDATE request SET
      status = ${status},
      blox_tx_id = COALESCE(${extra.bloxTxId ?? null}, blox_tx_id),
      release_at = COALESCE(${extra.releaseAt ?? null}, release_at),
      error = ${extra.error === undefined ? sql`error` : extra.error},
      updated_at = now()
    WHERE id = ${id}
      AND NOT (status IN ('COMPLETED', 'FAILED', 'CANCELLED') AND ${status} NOT IN ('COMPLETED', 'FAILED', 'CANCELLED'))
    RETURNING *`;
  return row;
}

export async function recordApproval(sql: Sql, a: { requestId: string; signer: string; action: string; sigHash: string; submittedTx?: string }) {
  await sql`INSERT INTO approval (request_id, signer, action, sig_hash, submitted_tx)
            VALUES (${a.requestId}, ${lc(a.signer)}, ${a.action}, ${a.sigHash}, ${a.submittedTx ? lc(a.submittedTx) : null})`;
}
export async function recordExecution(
  sql: Sql,
  e: { requestId: string; txHash: string; block: bigint; innerStatus: string; error?: string; gasUsed?: bigint; amountOut?: bigint },
) {
  await sql`INSERT INTO execution (request_id, tx_hash, block, inner_status, error, gas_used, amount_out)
            VALUES (${e.requestId}, ${e.txHash}, ${e.block}, ${e.innerStatus}, ${e.error ?? null}, ${e.gasUsed ?? null}, ${e.amountOut ?? null})
            ON CONFLICT (request_id, tx_hash) DO NOTHING`;
}
export async function executionsOf(sql: Sql, requestId: string) {
  return sql`SELECT * FROM execution WHERE request_id = ${requestId} ORDER BY id`;
}

// ---------------------------------------------------------------- audit
export async function audit(sql: Sql, e: { businessId?: string | null; actor: string; action: string; source: string; payload?: unknown }) {
  const body = json(e.payload ?? {});
  const hash = createHash("sha256").update(body).digest("hex");
  await sql`INSERT INTO audit_event (business_id, actor, action, source, payload, payload_hash)
            VALUES (${e.businessId ?? null}, ${e.actor}, ${e.action}, ${e.source}, ${sql.json(JSON.parse(body))}, ${hash})`;
}
export async function auditTrail(sql: Sql, businessId: string, limit = 50) {
  return sql`SELECT * FROM audit_event WHERE business_id = ${businessId} ORDER BY at DESC, id DESC LIMIT ${limit}`;
}

// ---------------------------------------------------------------- indexer cursor
export async function getCursor(sql: Sql, gov: string) {
  const [row] = await sql<{ last_block: bigint }[]>`SELECT last_block FROM indexer_cursor WHERE gov_account = ${lc(gov)}`;
  return row?.last_block;
}
export async function setCursor(sql: Sql, gov: string, block: bigint) {
  await sql`INSERT INTO indexer_cursor (gov_account, last_block) VALUES (${lc(gov)}, ${block})
            ON CONFLICT (gov_account) DO UPDATE SET last_block = GREATEST(indexer_cursor.last_block, EXCLUDED.last_block)`;
}

// ---------------------------------------------------------------- chain transactions (the Transactions tab)
export interface ChainTx {
  business_id: string;
  hash: string;
  block: bigint | null;
  at: Date | null;
  from_address: string;
  to_address: string | null;
  value: bigint;
  tag: string;
  label: string;
  status: "success" | "reverted" | "pending";
  gas_used: bigint | null;
  fee_wei: bigint | null;
  request_id: string | null;
  details: Record<string, unknown>;
  source: string;
  created_at: Date;
}
export interface ChainTxInput {
  businessId: string;
  hash: string;
  block?: bigint;
  at?: Date;
  from: string;
  to?: string | null;
  value?: bigint;
  tag: string;
  label: string;
  status: ChainTx["status"];
  gasUsed?: bigint;
  feeWei?: bigint;
  requestId?: string | null;
  details?: Record<string, unknown>;
  source: string;
}
/**
 * Insert or merge. Chain facts (block, time, status, gas) take the newer non-empty value; the tag and label stay as
 * first written unless that was only a generic fallback (`call.*`), so a service's specific tag ("gas.fund") is
 * never replaced by the Indexer's guess.
 */
export async function recordChainTx(sql: Sql, t: ChainTxInput) {
  await sql`INSERT INTO chain_tx (business_id, hash, block, at, from_address, to_address, value, tag, label, status, gas_used, fee_wei, request_id, details, source)
            VALUES (${t.businessId}, ${lc(t.hash)}, ${t.block ?? null}, ${t.at ?? null}, ${lc(t.from)}, ${t.to ? lc(t.to) : null}, ${t.value ?? 0n},
                    ${t.tag}, ${t.label}, ${t.status}, ${t.gasUsed ?? null}, ${t.feeWei ?? null}, ${t.requestId ?? null}, ${sql.json((t.details ?? {}) as any)}, ${t.source})
            ON CONFLICT (business_id, hash) DO UPDATE SET
              block      = COALESCE(EXCLUDED.block, chain_tx.block),
              at         = COALESCE(EXCLUDED.at, chain_tx.at),
              status     = CASE WHEN EXCLUDED.status = 'pending' THEN chain_tx.status ELSE EXCLUDED.status END,
              gas_used   = COALESCE(EXCLUDED.gas_used, chain_tx.gas_used),
              fee_wei    = COALESCE(EXCLUDED.fee_wei, chain_tx.fee_wei),
              request_id = COALESCE(chain_tx.request_id, EXCLUDED.request_id),
              tag        = CASE WHEN chain_tx.tag LIKE 'call.%' THEN EXCLUDED.tag ELSE chain_tx.tag END,
              label      = CASE WHEN chain_tx.tag LIKE 'call.%' THEN EXCLUDED.label ELSE chain_tx.label END,
              details    = EXCLUDED.details || chain_tx.details`;
}
/** Newest first (pending ones, which have no block yet, on top). */
export async function chainTxs(sql: Sql, businessId: string, limit = 200) {
  return sql<ChainTx[]>`SELECT * FROM chain_tx WHERE business_id = ${businessId}
                        ORDER BY block DESC NULLS FIRST, created_at DESC LIMIT ${limit}`;
}
export async function chainTxExists(sql: Sql, businessId: string, hash: string) {
  const [r] = await sql`SELECT 1 FROM chain_tx WHERE business_id = ${businessId} AND hash = ${lc(hash)} AND status <> 'pending'`;
  return !!r;
}

// ---------------------------------------------------------------- lookups used by the relayer / indexer
export async function principalBySignerRef(sql: Sql, businessId: string, signerRef: string) {
  const [row] = await sql<Principal[]>`SELECT * FROM (${PRINCIPALS(sql)}) p WHERE business_id = ${businessId} AND signer_ref = ${signerRef}`;
  return row;
}
/** The request whose approval / one-sig was broadcast in `txHash` (the Indexer's fallback when txId is new). */
export async function requestBySubmittedTx(sql: Sql, txHash: string) {
  const [row] = await sql<RequestRow[]>`
    SELECT r.* FROM request r JOIN approval a ON a.request_id = r.id WHERE a.submitted_tx = ${txHash.toLowerCase()} LIMIT 1`;
  return row;
}
export async function setApprovalTx(sql: Sql, requestId: string, sigHash: string, txHash: string) {
  await sql`UPDATE approval SET submitted_tx = ${txHash.toLowerCase()} WHERE request_id = ${requestId} AND sig_hash = ${sigHash}`;
}

// ---------------------------------------------------------------- suppliers (P6)
export interface Supplier {
  id: string;
  business_id: string;
  name: string;
  address: string;
  auto_pay: boolean;
}
export async function upsertSupplier(sql: Sql, s: { businessId: string; name: string; address: string; autoPay?: boolean }) {
  const [row] = await sql<Supplier[]>`
    INSERT INTO supplier (business_id, name, address, auto_pay) VALUES (${s.businessId}, ${s.name}, ${lc(s.address)}, ${s.autoPay ?? false})
    ON CONFLICT (business_id, name) DO UPDATE SET address = EXCLUDED.address, auto_pay = EXCLUDED.auto_pay
    RETURNING *`;
  return row;
}
/** Case-insensitive lookup by name ("acme design" → Acme Design). */
export async function supplierByName(sql: Sql, businessId: string, name: string) {
  const [row] = await sql<Supplier[]>`SELECT * FROM supplier WHERE business_id = ${businessId} AND lower(name) = lower(${name.trim()})`;
  return row;
}
export async function supplierByAddress(sql: Sql, businessId: string, address: string) {
  const [row] = await sql<Supplier[]>`SELECT * FROM supplier WHERE business_id = ${businessId} AND address = ${lc(address)}`;
  return row;
}
export async function listSuppliers(sql: Sql, businessId: string) {
  return sql<Supplier[]>`SELECT * FROM supplier WHERE business_id = ${businessId} ORDER BY name`;
}
export async function setRequestDetails(sql: Sql, id: string, d: { tokenOut?: string; reason?: string; details?: Record<string, unknown> }) {
  await sql`UPDATE request SET
      token_out = COALESCE(${d.tokenOut ?? null}, token_out),
      reason = COALESCE(${d.reason ?? null}, reason),
      details = details || ${sql.json(JSON.parse(json(d.details ?? {})))},
      updated_at = now()
    WHERE id = ${id}`;
}
export async function businessById(sql: Sql, id: string) {
  const [row] = await sql<Business[]>`SELECT * FROM business WHERE id = ${id}`;
  return row;
}
/** Idempotency: a retried Slack action / MCP call with the same key finds the request it already made. */
export async function requestByKey(sql: Sql, businessId: string, requestKey: string) {
  const [row] = await sql<RequestRow[]>`SELECT * FROM request WHERE business_id = ${businessId} AND request_key = ${requestKey}`;
  return row;
}

// ---------------------------------------------------------------- portal (Privy logins)
/** A business the portal creates before onboarding: no 0xGov / vault yet. */
export async function createPortalBusiness(sql: Sql, b: { slug: string; name: string; ownerWallet: string; ownerPrivyUserId: string; ownerEmail?: string; factory: string }) {
  const [row] = await sql<Business[]>`
    INSERT INTO business (slug, name, owner_wallet, owner_privy_user_id, owner_email, factory)
    VALUES (${b.slug}, ${b.name}, ${lc(b.ownerWallet)}, ${b.ownerPrivyUserId}, ${b.ownerEmail ? lc(b.ownerEmail) : null}, ${lc(b.factory)})
    ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, owner_email = COALESCE(EXCLUDED.owner_email, business.owner_email)
      WHERE business.owner_privy_user_id = EXCLUDED.owner_privy_user_id AND business.gov_account IS NULL
    RETURNING *`;
  return row; // undefined: the slug belongs to someone else (or is already live)
}
/** The owner's own business with this slug (to resume a run that stopped after the account was minted). */
export async function ownedBusinessBySlug(sql: Sql, slug: string, ownerPrivyUserId: string) {
  const [row] = await sql<Business[]>`SELECT * FROM business WHERE slug = ${slug} AND owner_privy_user_id = ${ownerPrivyUserId}`;
  return row;
}
export async function setBusinessBroadcaster(sql: Sql, id: string, ref: string | null, address: string | null) {
  await sql`UPDATE business SET broadcaster_ref = ${ref}, broadcaster_address = ${address ? lc(address) : null} WHERE id = ${id}`;
}
export async function setBusinessChain(sql: Sql, id: string, gov: string, vault: string) {
  await sql`UPDATE business SET gov_account = ${lc(gov)}, vault = ${lc(vault)} WHERE id = ${id}`;
}
/** Merge into business.onboarding; `line` appends to its log. */
export async function setOnboarding(sql: Sql, id: string, patch: Onboarding, line?: string) {
  const add = line ? [{ at: new Date().toISOString(), line }] : [];
  await sql`UPDATE business SET onboarding = onboarding || ${sql.json(JSON.parse(json(patch)))}
      || jsonb_build_object('log', COALESCE(onboarding->'log', '[]'::jsonb) || ${sql.json(add)}::jsonb)
    WHERE id = ${id}`;
}

export interface PortalMembership {
  business: Business;
  role: "owner" | "member";
  principal?: Principal;
}
/** Every business a Privy user can open: as owner (by Privy id) or as a member (by email or Privy id). */
export async function businessesForPrivyUser(sql: Sql, privyUserId: string, email?: string): Promise<PortalMembership[]> {
  const owned = await sql<Business[]>`SELECT * FROM business WHERE owner_privy_user_id = ${privyUserId} ORDER BY created_at`;
  const mine = await sql<(Principal & { b_id: string })[]>`
    SELECT 'member' AS kind, m.id, m.business_id, COALESCE(m.display_name, m.slack_user_id, m.email) AS name, m.signer_ref, m.address, m.roles, m.status, m.business_id AS b_id
    FROM member m
    WHERE m.status = 'active' AND (m.privy_user_id = ${privyUserId} OR (${email ?? null}::text IS NOT NULL AND m.email = ${email ? lc(email) : null}))`;
  const out: PortalMembership[] = owned.map((business) => ({ business, role: "owner" as const }));
  for (const p of mine) {
    if (out.some((o) => o.business.id === p.b_id)) continue;
    const business = await businessById(sql, p.b_id);
    if (business) out.push({ business, role: "member", principal: p });
  }
  return out;
}
/** Remember which Privy user a member row belongs to (first login by email). */
export async function linkMemberPrivy(sql: Sql, memberId: string, privyUserId: string) {
  await sql`UPDATE member SET privy_user_id = ${privyUserId} WHERE id = ${memberId} AND privy_user_id IS NULL`;
}
export async function principalByPrivy(sql: Sql, businessId: string, privyUserId: string, email?: string) {
  const [row] = await sql<Principal[]>`
    SELECT 'member' AS kind, id, business_id, COALESCE(display_name, slack_user_id, email) AS name, signer_ref, address, roles, status
    FROM member WHERE business_id = ${businessId}
      AND (privy_user_id = ${privyUserId} OR (${email ?? null}::text IS NOT NULL AND email = ${email ? lc(email) : null}))
    ORDER BY (privy_user_id = ${privyUserId}) DESC NULLS LAST LIMIT 1`;
  return row;
}
export async function upsertPortalMember(sql: Sql, m: { businessId: string; email: string; displayName: string; signerRef: string; address: string; roles: string[] }) {
  const [row] = await sql`
    INSERT INTO member (business_id, email, display_name, signer_ref, address, roles)
    VALUES (${m.businessId}, ${lc(m.email)}, ${m.displayName}, ${m.signerRef}, ${lc(m.address)}, ${m.roles})
    ON CONFLICT (business_id, email) WHERE email IS NOT NULL DO UPDATE SET
      display_name = EXCLUDED.display_name, signer_ref = EXCLUDED.signer_ref, address = EXCLUDED.address, roles = EXCLUDED.roles, status = 'active'
    RETURNING *`;
  return row;
}
export interface TeamRow {
  kind: "member" | "agent";
  id: string;
  name: string;
  email: string | null;
  address: string;
  signer_ref: string;
  roles: string[];
  status: "active" | "revoked";
  created_at: Date;
}
export async function listTeam(sql: Sql, businessId: string) {
  return sql<TeamRow[]>`
    SELECT 'member' AS kind, id, COALESCE(display_name, slack_user_id, email) AS name, email, address, signer_ref, roles, status, created_at FROM member WHERE business_id = ${businessId}
    UNION ALL
    SELECT 'agent' AS kind, id, name, NULL AS email, address, signer_ref, roles, status, created_at FROM agent WHERE business_id = ${businessId}
    ORDER BY created_at`;
}
export async function listRequests(sql: Sql, businessId: string, limit = 100) {
  return sql<RequestRow[]>`SELECT * FROM request WHERE business_id = ${businessId} ORDER BY created_at DESC LIMIT ${limit}`;
}

/** Names for every address a business knows: owner, team, agents, suppliers, its own broadcaster (lowercase keys). */
export async function addressBook(sql: Sql, businessId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const [b] = await sql<Business[]>`SELECT * FROM business WHERE id = ${businessId}`;
  if (!b) return out;
  for (const s of await sql<{ address: string; name: string }[]>`SELECT address, name FROM supplier WHERE business_id = ${businessId}`) out[lc(s.address)] = s.name;
  for (const a of await sql<{ address: string | null; name: string }[]>`SELECT address, name FROM agent WHERE business_id = ${businessId}`) if (a.address) out[lc(a.address)] = a.name;
  for (const m of await sql<{ address: string | null; display_name: string | null; email: string | null }[]>`SELECT address, display_name, email FROM member WHERE business_id = ${businessId}`)
    if (m.address) out[lc(m.address)] = m.display_name ?? m.email ?? m.address;
  if (b.broadcaster_address) out[lc(b.broadcaster_address)] = "Broadcaster";
  out[lc(b.owner_wallet)] = "Owner";
  return out;
}

/** Businesses someone can open in the portal: a Privy owner, or a member who signs in by email. */
export async function portalBusinesses(sql: Sql) {
  return sql<Business[]>`SELECT * FROM business b WHERE gov_account IS NOT NULL AND (owner_privy_user_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM member m WHERE m.business_id = b.id AND m.email IS NOT NULL AND m.status = 'active'))`;
}


// ---------------------------------------------------------------- Slack (workspace binding, people linked by email)
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => {
  const pick = () => Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  return `NS-${pick()}-${pick()}`;
};
/** A one-time code the owner types in Slack (/notslack connect <code>) to bind that workspace to this business. */
export async function createSlackConnectCode(sql: Sql, businessId: string, ttlMinutes = 60) {
  const code = newCode();
  const [row] = await sql<{ code: string; expires_at: Date }[]>`
    INSERT INTO slack_connect (code, business_id, expires_at) VALUES (${code}, ${businessId}, now() + ${ttlMinutes} * interval '1 minute')
    RETURNING code, expires_at`;
  return row;
}
/** Consumes a code (single use) and binds the Slack workspace. Returns undefined for an unknown, used or expired code. */
export async function bindSlackWorkspace(sql: Sql, code: string, teamId: string) {
  return sql.begin(async (tx) => {
    const [c] = await tx<{ business_id: string }[]>`
      UPDATE slack_connect SET used_at = now() WHERE code = ${code.trim().toUpperCase()} AND used_at IS NULL AND expires_at > now() RETURNING business_id`;
    if (!c) return undefined;
    await tx`UPDATE business SET slack_team_id = NULL WHERE slack_team_id = ${teamId} AND id <> ${c.business_id}`;
    const [b] = await tx<Business[]>`UPDATE business SET slack_team_id = ${teamId} WHERE id = ${c.business_id} RETURNING *`;
    return b;
  });
}
export async function unbindSlackWorkspace(sql: Sql, businessId: string) {
  await sql`UPDATE business SET slack_team_id = NULL, owner_slack_user_id = NULL WHERE id = ${businessId}`;
  await sql`UPDATE member SET slack_user_id = NULL WHERE business_id = ${businessId}`;
}
/** Every business that has a Slack workspace (the feed poller walks these). */
export async function slackBusinesses(sql: Sql) {
  return sql<Business[]>`SELECT * FROM business WHERE slack_team_id IS NOT NULL AND gov_account IS NOT NULL AND vault IS NOT NULL`;
}
/**
 * Links a Slack user to the person with this email: the owner (owner_email) or a member (member.email).
 * Slack verifies emails, so the Slack app, which we trust over HMAC, may assert it.
 */
export async function linkSlackUser(sql: Sql, businessId: string, email: string, slackUserId: string) {
  const e = lc(email);
  const [owner] = await sql<Business[]>`SELECT * FROM business WHERE id = ${businessId} AND lower(owner_email) = ${e}`;
  if (owner) {
    await sql`UPDATE business SET owner_slack_user_id = ${slackUserId} WHERE id = ${businessId}`;
    // an owner who is also on the team (same email) acts as that member too, so they can request payments
    const [self] = await sql<{ id: string }[]>`SELECT id FROM member WHERE business_id = ${businessId} AND email = ${e} AND status = 'active'`;
    if (self) {
      await sql`UPDATE member SET slack_user_id = NULL WHERE business_id = ${businessId} AND slack_user_id = ${slackUserId} AND id <> ${self.id}`;
      await sql`UPDATE member SET slack_user_id = ${slackUserId} WHERE id = ${self.id}`;
    }
    return { kind: "owner" as const, id: owner.id, roles: ["OWNER"] };
  }
  // a Slack id belongs to one person: free it first so re-linking after an email change works
  const [m] = await sql<{ id: string; roles: string[] }[]>`SELECT id, roles FROM member WHERE business_id = ${businessId} AND email = ${e} AND status = 'active'`;
  if (!m) return undefined;
  await sql`UPDATE member SET slack_user_id = NULL WHERE business_id = ${businessId} AND slack_user_id = ${slackUserId} AND id <> ${m.id}`;
  await sql`UPDATE member SET slack_user_id = ${slackUserId} WHERE id = ${m.id}`;
  return { kind: "member" as const, id: m.id, roles: m.roles };
}
export interface SlackPerson {
  kind: "owner" | "member" | "agent";
  id: string;
  name: string;
  email: string | null;
  roles: string[];
  slackUserId: string | null;
  status: "active" | "revoked";
}
/** Everyone in the business with their Slack link state (owner first). */
export async function slackPeople(sql: Sql, b: Business): Promise<SlackPerson[]> {
  const out: SlackPerson[] = [];
  if (b.owner_email || b.owner_slack_user_id)
    out.push({ kind: "owner", id: b.id, name: "Owner", email: b.owner_email, roles: ["OWNER"], slackUserId: b.owner_slack_user_id, status: "active" });
  const members = await sql<{ id: string; name: string; email: string | null; roles: string[]; slack_user_id: string | null; status: "active" | "revoked" }[]>`
    SELECT id, COALESCE(display_name, email, slack_user_id) AS name, email, roles, slack_user_id, status FROM member WHERE business_id = ${b.id} ORDER BY created_at`;
  for (const m of members) out.push({ kind: "member", id: m.id, name: m.name, email: m.email, roles: m.roles, slackUserId: m.slack_user_id, status: m.status });
  const agents = await sql<{ id: string; name: string; roles: string[]; status: "active" | "revoked" }[]>`SELECT id, name, roles, status FROM agent WHERE business_id = ${b.id} ORDER BY created_at`;
  for (const a of agents) out.push({ kind: "agent", id: a.id, name: a.name, email: null, roles: a.roles, slackUserId: null, status: a.status });
  return out;
}
export async function setOwnerWalletId(sql: Sql, businessId: string, walletId: string) {
  await sql`UPDATE business SET owner_wallet_id = ${walletId} WHERE id = ${businessId} AND owner_wallet_id IS DISTINCT FROM ${walletId}`;
}
