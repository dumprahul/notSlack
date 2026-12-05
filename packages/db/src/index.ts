// @notslack/db — typed queries over the §13.4 schema.
// Addresses are stored lowercase; amounts are numeric(78,0) and come back as bigint.
import { createHash } from "node:crypto";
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
  SELECT 'member' AS kind, id, business_id, COALESCE(display_name, slack_user_id) AS name, signer_ref, address, roles, status FROM member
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
