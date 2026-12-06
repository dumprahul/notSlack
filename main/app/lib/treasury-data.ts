/**
 * Mock data shaped to match the notSlack backend (architecture/build-plan.md,
 * orchestrator `overview` response + Postgres `request`/`member`/`supplier`
 * tables). Swap these for live API calls later — the shapes are the contract.
 */

export type Token = "USDC" | "OpenUSD" | "ETH";

export const TOKENS: Token[] = ["USDC", "OpenUSD", "ETH"];

export type Bucket = "fast" | "daily" | "agent" | "auto" | "swap";

// 10 per-token limits — matches the TokenPolicy struct enforced by the
// BusinessTreasury contract (config doc §4.1, packages/blox).
export type TokenPolicy = {
  token: Token;
  enabled: boolean;
  fastCap: number;
  dailyLimit: number;
  agentCap: number;
  agentDailyLimit: number;
  autoCap: number;
  autoDailyLimit: number;
  swapCap: number;
  dailySwapLimit: number;
  agentSwapCap: number;
  agentDailySwapLimit: number;
};

// Defaults from the config doc §4.1 (stable columns vs ETH column).
export const POLICIES: Record<Token, TokenPolicy> = {
  USDC: {
    token: "USDC", enabled: true,
    fastCap: 500, dailyLimit: 5000,
    agentCap: 200, agentDailyLimit: 1000,
    autoCap: 100, autoDailyLimit: 300,
    swapCap: 1000, dailySwapLimit: 10000,
    agentSwapCap: 200, agentDailySwapLimit: 1000,
  },
  OpenUSD: {
    token: "OpenUSD", enabled: true,
    fastCap: 500, dailyLimit: 5000,
    agentCap: 200, agentDailyLimit: 1000,
    autoCap: 100, autoDailyLimit: 300,
    swapCap: 1000, dailySwapLimit: 10000,
    agentSwapCap: 200, agentDailySwapLimit: 1000,
  },
  ETH: {
    token: "ETH", enabled: true,
    fastCap: 0.2, dailyLimit: 2,
    agentCap: 0.08, agentDailyLimit: 0.4,
    autoCap: 0.04, autoDailyLimit: 0.12,
    swapCap: 0.4, dailySwapLimit: 4,
    agentSwapCap: 0.08, agentDailySwapLimit: 0.4,
  },
};

// Token on-chain metadata (config doc §4 header table).
export const TOKEN_META: Record<Token, { address: string; decimals: number; label: string }> = {
  USDC: { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", decimals: 6, label: "USDC" },
  OpenUSD: { address: "0xdDEceb3220912d2cB1caF8b5EdC96b028B41AA55", decimals: 6, label: "OpenUSD (testnet USDT)" },
  ETH: { address: "0x0000000000000000000000000000000000000000", decimals: 18, label: "ETH" },
};

export type Balance = {
  token: Token;
  balance: number;
  usd: number;
  spentToday: number; // against dailyLimit
  trend: number[]; // 7-day balance, oldest → newest
};

export const BALANCES: Balance[] = [
  { token: "USDC", balance: 42880.5, usd: 42880.5, spentToday: 1240, trend: [38200, 39100, 40500, 40200, 41800, 42100, 42880.5] },
  { token: "OpenUSD", balance: 18600, usd: 18600, spentToday: 300, trend: [12000, 13500, 15000, 16800, 17200, 18100, 18600] },
  { token: "ETH", balance: 3.42, usd: 11286, spentToday: 0.18, trend: [2.1, 2.4, 2.9, 3.0, 3.1, 3.3, 3.42] },
];

export const TREASURY_USD = BALANCES.reduce((s, b) => s + b.usd, 0);

// Net-flow series for the tracking chart (UTC ms, value in USD).
// Anchored to a fixed epoch (not Date.now()) so it's deterministic and safe
// to compute during static prerender; spacing is what the chart cares about.
const CHART_ANCHOR = Date.UTC(2026, 11, 6); // 2026-12-06
export function flowSeries(days: number, start: number, drift: number, vol: number, seed = 7) {
  const now = CHART_ANCHOR;
  const day = 86_400_000;
  let v = start;
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const out: { date: number; value: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    v = Math.max(0, v + drift + (rnd() - 0.5) * vol);
    out.push({ date: now - i * day, value: Math.round(v) });
  }
  return out;
}

export type Supplier = {
  name: string;
  address: string;
  autoPay: boolean;
  monthlyCap?: number;
  monthLeft?: number;
  token?: Token;
};

export const SUPPLIERS: Supplier[] = [
  { name: "Vercel", address: "0x4a1c…9e2c", autoPay: true, monthlyCap: 5000, monthLeft: 800, token: "USDC" },
  { name: "AWS", address: "0x7bD3…1560", autoPay: true, monthlyCap: 20000, monthLeft: 1060, token: "USDC" },
  { name: "Linear", address: "0x9f84…bc11", autoPay: false },
  { name: "Datadog", address: "0x63a9…fDe4", autoPay: true, monthlyCap: 8000, monthLeft: 500, token: "USDC" },
  { name: "Alchemy", address: "0xca3a…F09b", autoPay: false },
  { name: "Figma", address: "0x10b9…5864", autoPay: false },
];

export type RequestStatus =
  | "NEW" | "APPROVING" | "COMPLETED" | "FAILED" | "CANCELLED" | "TIMELOCK";

export type RequestFn =
  | "pay" | "payLarge" | "agentPay" | "agentAutoPay" | "swap" | "agentSwap"
  | "pause" | "unpause" | "setTokenPolicy" | "setRecipient" | "setAutoPay" | "setPool" | "setSwapParams" | "setTimeLock";

export type TreasuryRequest = {
  id: string;
  fn: RequestFn;
  token: Token;
  amount: number;
  supplier: string;
  requester: string;
  status: RequestStatus;
  ref?: string;
  createdAt: string; // ISO
  releaseAt?: string; // for TIMELOCK
  deadline?: string;
  error?: string;
  /** Backend request id (live data). */
  uuid?: string;
  /** The backend row as received (live data). */
  raw?: import("./portal").RawRequest;
};

export const REQUESTS: TreasuryRequest[] = [
  { id: "REQ-241", fn: "pay", token: "USDC", amount: 420, supplier: "Linear", requester: "Priya N.", status: "COMPLETED", ref: "INV-5521", createdAt: "2026-12-06T08:12:00Z" },
  { id: "REQ-240", fn: "payLarge", token: "ETH", amount: 1.5, supplier: "AWS", requester: "Finance", status: "TIMELOCK", ref: "INV-9007", createdAt: "2026-12-05T13:14:00Z", releaseAt: "2026-12-06T13:14:00Z", deadline: "2026-12-08T13:14:00Z" },
  { id: "REQ-239", fn: "agentAutoPay", token: "USDC", amount: 18940.5, supplier: "AWS", requester: "Invoice Bot", status: "COMPLETED", ref: "INV-8841", createdAt: "2026-12-05T09:40:00Z" },
  { id: "REQ-238", fn: "pay", token: "OpenUSD", amount: 1440, supplier: "Notion", requester: "Priya N.", status: "APPROVING", ref: "INV-5522", createdAt: "2026-12-06T07:55:00Z" },
  { id: "REQ-237", fn: "swap", token: "USDC", amount: 1000, supplier: "— (→ OpenUSD)", requester: "Finance", status: "COMPLETED", createdAt: "2026-12-05T18:02:00Z" },
  { id: "REQ-236", fn: "agentPay", token: "USDC", amount: 960, supplier: "Datadog", requester: "Invoice Bot", status: "APPROVING", ref: "INV-8842", createdAt: "2026-12-06T06:30:00Z" },
  { id: "REQ-235", fn: "pay", token: "USDC", amount: 2160, supplier: "Figma", requester: "Design", status: "FAILED", ref: "INV-5519", createdAt: "2026-12-04T11:20:00Z", error: "AboveFastCap" },
  { id: "REQ-234", fn: "agentSwap", token: "ETH", amount: 0.4, supplier: "— (→ OpenUSD)", requester: "Invoice Bot", status: "COMPLETED", createdAt: "2026-12-04T15:45:00Z" },
];

export type Member = {
  name: string;
  address: string;
  roles: string[];
  status: "active" | "revoked";
  /** Sign-in email (Privy); members are invited by email. */
  email?: string;
  kind?: "member" | "agent";
  id?: string;
};

export const MEMBERS: Member[] = [
  { name: "Arjun (Owner)", address: "0x527b…dF1e", roles: ["OWNER", "ADMIN"], status: "active" },
  { name: "Priya N.", address: "0x8f21…6a04", roles: ["REQUESTER", "FAST_APPROVER"], status: "active" },
  { name: "Meera", address: "0x3c44…6060", roles: ["RECOVERY", "GUARDIAN", "VETOER"], status: "active" },
  { name: "Invoice Bot", address: "0xa1b2…c3d4", roles: ["AGENT"], status: "active" },
  { name: "Risk Agent", address: "0xd4c9…C6C7", roles: ["VETOER", "GUARDIAN"], status: "active" },
];

export const ONBOARDING = { done: 9, total: 9 };

export const TIMELOCK = { seconds: 86_400, text: "24 hours" };

export const BUSINESS = {
  name: "Nimbus Labs",
  slug: "nimbus-labs",
  gov: "0x527b…dF1e",
  vault: "0xd4c9…C6C7",
};

/* -------------------------------------------------------------------------- */
/*  Business configuration — matches BusinessSetup + Org (config doc §16,      */
/*  packages/blox). This is what the Configurations wizard writes into the     */
/*  vault at creation and what Settings edits afterwards (behind change badges).*/
/* -------------------------------------------------------------------------- */

// §12 — every field carries exactly one of these after launch.
export type ChangeBadge = "instant" | "veto" | "locked";

export const BADGE_META: Record<ChangeBadge, { label: string; blurb: string }> = {
  instant: { label: "Instant", blurb: "Save → owner passkey → done. Posts an FYI in Slack." },
  veto: { label: "24h veto window", blurb: "Creates a pending change with a countdown and a diff. Vetoers can stop it; the owner applies it after the window." },
  locked: { label: "Cannot change", blurb: "Fixed at creation. Read-only." },
};

export const POOLS = [
  { pair: "ETH / USDC", fee: "0.05%", note: "Guarded by TreasuryGuardHook" },
  { pair: "ETH / OpenUSD", fee: "0.05%", note: "Guarded" },
  { pair: "USDC / OpenUSD", fee: "0.01%", note: "Stable ↔ stable, guarded" },
] as const;

export type PoolPair = (typeof POOLS)[number]["pair"];

export type RoleCode = "REQUESTER" | "FAST_APPROVER" | "VETOER" | "GUARDIAN" | "OWNER";

// §8 — role catalogue with the on-chain max slot counts.
export const ROLE_CATALOG: { code: RoleCode; label: string; can: string; max: number }[] = [
  { code: "OWNER", label: "Owner", can: "Release big payments, change rules, manage team", max: 1 },
  { code: "REQUESTER", label: "Requester", can: "Ask for payments and swaps", max: 10 },
  { code: "FAST_APPROVER", label: "Approver", can: "One-click approve small payments, agent requests, swaps", max: 5 },
  { code: "VETOER", label: "Vetoer", can: "Stop big payments and rule changes during the window", max: 20 },
  { code: "GUARDIAN", label: "Guardian", can: "Freeze all payments instantly", max: 3 },
];

export type AgentType = "worker" | "watchdog";

export type AgentConfig = {
  name: string;
  type: AgentType;
  hosted: boolean; // false = own MCP (gets API key)
  canRequest: boolean;
  canAutoPay: boolean;
  canSwap: boolean;
};

export const AGENTS_CONFIG: AgentConfig[] = [
  { name: "Invoice Bot", type: "worker", hosted: true, canRequest: true, canAutoPay: true, canSwap: true },
  { name: "Risk Agent", type: "watchdog", hosted: true, canRequest: false, canAutoPay: false, canSwap: false },
];

export type BusinessConfig = {
  // §3 business basics
  name: string;
  slug: string; // ≤ 32 bytes, locked after launch
  /** Recovery: a team member's email or any 0x address ("" = the first guardian). */
  recovery: string;
  /** Who submits this business's signed actions: the shared notSlack relayer or a dedicated one. */
  broadcaster?: "notslack" | "dedicated";
  admin: string;
  timeLockSec: number; // 86_400 … 7_776_000
  guardians: string[]; // max 3
  // §4
  tokens: Record<Token, TokenPolicy>;
  // §5
  suppliers: Supplier[];
  autoPayEnabled: boolean;
  // §6 swaps
  pools: Record<PoolPair, { staff: boolean; agent: boolean }>;
  maxSlippageBps: number; // 0 … 1000
  maxAgentSwapsPerDay: number; // 0 … 255
  // §7 slack
  slackChannel: string;
  // §8/§9
  roles: Member[];
  agents: AgentConfig[];
};

export const BUSINESS_CONFIG: BusinessConfig = {
  name: BUSINESS.name,
  slug: BUSINESS.slug,
  recovery: "Meera",
  admin: "Arjun (Owner)",
  timeLockSec: TIMELOCK.seconds,
  guardians: ["Meera", "Risk Agent"],
  tokens: POLICIES,
  suppliers: SUPPLIERS,
  autoPayEnabled: true,
  pools: {
    "ETH / USDC": { staff: true, agent: true },
    "ETH / OpenUSD": { staff: true, agent: true },
    "USDC / OpenUSD": { staff: true, agent: true },
  },
  maxSlippageBps: 50,
  maxAgentSwapsPerDay: 10,
  slackChannel: "#finance-approvals",
  roles: MEMBERS,
  agents: AGENTS_CONFIG,
};

// Read-only platform values (§15) + swap guards (§6) to show next to config.
export const PLATFORM_VALUES = [
  { label: "Approval signature lifetime", value: "Human 10 min · agent 5 min" },
  { label: "Daily budget reset", value: "Every 24h (UTC)" },
  { label: "Pool price guard", value: "Within 1.5% of Chainlink" },
  { label: "Max single swap", value: "$250,000" },
  { label: "Agent swap cooldown", value: "60 s per vault" },
  { label: "ETH price", value: "Chainlink ETH/USD (max 6h old)" },
  { label: "Stablecoin price (testnet)", value: "Fixed $1.00" },
] as const;
