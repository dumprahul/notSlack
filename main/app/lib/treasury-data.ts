/**
 * Mock data shaped to match the notSlack backend (architecture/build-plan.md,
 * orchestrator `overview` response + Postgres `request`/`member`/`supplier`
 * tables). Swap these for live API calls later — the shapes are the contract.
 */

export type Token = "USDC" | "OpenUSD" | "ETH";

export const TOKENS: Token[] = ["USDC", "OpenUSD", "ETH"];

export type Bucket = "fast" | "daily" | "agent" | "auto" | "swap";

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
};

// Defaults from the architecture (TokenPolicy table, stable vs ETH columns).
export const POLICIES: Record<Token, TokenPolicy> = {
  USDC: {
    token: "USDC", enabled: true,
    fastCap: 500, dailyLimit: 5000,
    agentCap: 200, agentDailyLimit: 1000,
    autoCap: 100, autoDailyLimit: 300,
    swapCap: 1000, dailySwapLimit: 10000,
  },
  OpenUSD: {
    token: "OpenUSD", enabled: true,
    fastCap: 500, dailyLimit: 5000,
    agentCap: 200, agentDailyLimit: 1000,
    autoCap: 100, autoDailyLimit: 300,
    swapCap: 1000, dailySwapLimit: 10000,
  },
  ETH: {
    token: "ETH", enabled: true,
    fastCap: 0.2, dailyLimit: 2,
    agentCap: 0.08, agentDailyLimit: 0.4,
    autoCap: 0.04, autoDailyLimit: 0.12,
    swapCap: 0.4, dailySwapLimit: 4,
  },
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
  | "pay" | "payLarge" | "agentPay" | "agentAutoPay" | "swap" | "agentSwap";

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
