"use client";

// Live data for every portal page, in the shapes of treasury-data.ts (those types are the contract).
// Reads come from the Orchestrator through /api/portal/<action>; the signed-in user's Privy token rides along.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePrivy, useSigners } from "@privy-io/react-auth";
import { setConfigured } from "./config-state";
import {
  POLICIES,
  TOKENS,
  type Balance,
  type Member,
  type RequestStatus,
  type Supplier,
  type Token,
  type TokenPolicy,
  type TreasuryRequest,
} from "./treasury-data";

// ------------------------------------------------------------ backend shapes
export interface BusinessRef {
  id: string;
  slug: string;
  name: string;
  role: "owner" | "member";
  roles: string[];
  live: boolean;
  gov: string | null;
  vault: string | null;
  onboarding: "draft" | "running" | "done" | "failed";
  /** The business's broadcaster address (null before setup). */
  broadcaster: string | null;
  /** A Slack workspace is bound to this business. */
  slackConnected?: boolean;
}
interface Session {
  user: { id: string; email: string | null; wallet: string | null };
  /** The shared notSlack relayer address (default broadcaster). */
  relayer?: string;
  /** The app's session signer; owner actions need it on the owner's embedded wallet. */
  ownerSigner?: { id: string; ready: boolean } | null;
  businesses: BusinessRef[];
}
type Buckets = Record<"payments" | "agentPay" | "autoPay" | "swaps" | "agentSwaps", string>;
export interface Overview {
  business: string;
  vault: string;
  gov: string;
  role: "owner" | "member";
  roles: string[];
  prices: Record<Token, number>;
  paused: boolean;
  autoPayEnabled: boolean;
  timeLock: { seconds: string | number; text: string };
  tokens: { token: Token; balance: string; enabled: boolean; caps: Record<string, string>; leftToday: Buckets; dailyLimit: Buckets }[];
  suppliers: { name: string; address: string; autoPay: boolean; monthLeft: Record<string, string>; monthCap: Record<string, string> }[];
  swapGuard: {
    maxDeviationBps: number;
    maxSwapUsd: string;
    agentCooldownSec: number;
    agentReadyIn: number;
    pools: { name: string; guarded: boolean; deviationBps: number; staffAllowed: boolean; agentAllowed: boolean; tradable: boolean }[];
  };
}
export interface RawRequest {
  id: string;
  fn: string;
  status: string;
  amount?: string;
  tokenOut?: string;
  supplier?: string;
  ref?: string;
  reason?: string;
  txId?: string;
  releaseAt?: string;
  error?: string;
  requester: string;
  token: Token | null;
  createdAt: string;
  deadline?: string;
  details?: Record<string, unknown>;
}
export interface TeamMember {
  kind: "member" | "agent";
  id: string;
  name: string;
  email: string | null;
  address: string;
  roles: string[];
  status: "active" | "revoked";
  wallet: string;
}
export interface Activity {
  at: string;
  actor: string;
  action: string;
  source: string;
  /** One line for people ("Invoice Bot tried to pay 300 OpenUSD to CloudHost: refused, AboveAgentCap …"). */
  text: string;
  tone: "ok" | "refused" | "pending" | "info";
  requestId?: string;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------ mapping to the UI's contract
export const num = (s?: string | number | null) => (s == null ? 0 : typeof s === "number" ? s : Number(String(s).replace(/,/g, "")) || 0);
const OWNER_FNS = new Set(["setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setSwapParams", "unpause", "setTimeLock"]);
const PAYMENT_FNS = new Set(["pay", "payLarge", "agentPay", "agentAutoPay"]);

export function mapStatus(r: RawRequest): RequestStatus {
  switch (r.status) {
    case "COMPLETED":
      return "COMPLETED";
    case "CANCELLED":
      return "CANCELLED";
    case "FAILED":
    case "ERROR":
    case "EXPIRED":
      return "FAILED";
    case "NEW":
      return "NEW";
    default:
      return r.releaseAt ? "TIMELOCK" : "APPROVING";
  }
}

export function mapRequest(r: RawRequest): TreasuryRequest {
  const [amt, tok] = (r.amount ?? "").split(" ");
  const supplier = OWNER_FNS.has(r.fn) ? "Rule change" : r.fn === "pause" ? "Pause" : r.tokenOut ? `— (→ ${r.tokenOut})` : (r.supplier ?? "—");
  return {
    id: `REQ-${r.id.slice(0, 6)}`,
    uuid: r.id,
    fn: r.fn as TreasuryRequest["fn"],
    token: ((tok as Token) ?? r.token ?? "USDC") as Token,
    amount: num(amt),
    supplier,
    requester: r.requester,
    status: mapStatus(r),
    ref: r.ref,
    createdAt: r.createdAt,
    releaseAt: r.releaseAt,
    deadline: r.deadline,
    error: r.error ?? (r.details?.rejectReason as string | undefined),
    raw: r,
  };
}

const DAY = 86_400_000;
/** Daily USD value and outflow, reconstructed backwards from today's balances and completed payments. */
function series(totalUsd: number, requests: TreasuryRequest[], prices: Record<Token, number>, days: number) {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const out = new Map<number, number>();
  for (const r of requests) {
    if (r.status !== "COMPLETED" || !PAYMENT_FNS.has(r.fn)) continue;
    const d = Math.floor(new Date(r.createdAt).getTime() / DAY) * DAY;
    out.set(d, (out.get(d) ?? 0) + r.amount * (prices[r.token] ?? 1));
  }
  const value: { date: number; value: number }[] = [];
  const spend: { date: number; value: number }[] = [];
  let v = totalUsd;
  for (let i = 0; i < days; i++) {
    const d = today - i * DAY;
    value.unshift({ date: d, value: Math.round(v) });
    spend.unshift({ date: d, value: Math.round(out.get(d) ?? 0) });
    v += out.get(d) ?? 0;
  }
  return { value, spend };
}

// ------------------------------------------------------------ context
interface PortalState {
  ready: boolean;
  /** The shared notSlack relayer address. */
  relayer?: string;
  user?: Session["user"];
  businesses: BusinessRef[];
  business?: BusinessRef;
  selectBusiness: (id: string | null) => void;
  /** Business is live on chain and the vault is readable. */
  live: boolean;
  isOwner: boolean;
  overview?: Overview;
  balances: Balance[];
  policies: Record<Token, TokenPolicy>;
  treasuryUsd: number;
  requests: TreasuryRequest[];
  suppliers: Supplier[];
  members: Member[];
  team: TeamMember[];
  activity: Activity[];
  flows: { value: Record<"7D" | "30D" | "90D", { date: number; value: number }[]>; spend: Record<"7D" | "30D" | "90D", { date: number; value: number }[]> };
  error?: string;
  refresh: () => Promise<void>;
  api: <T = unknown>(action: string, body?: Record<string, unknown>) => Promise<T>;
  /** api() bound to the current business. */
  act: <T = unknown>(action: string, body?: Record<string, unknown>) => Promise<T>;
}

const Ctx = createContext<PortalState | null>(null);
/** Portal actions the backend signs with the owner's embedded wallet. */
const OWNER_SIGNED = new Set(["onboard", "updateTeam", "ownerChange", "ownerRelease", "ownerCancel", "ownerTimeLock"]);
const STORE_KEY = "notslack.business";

export function PortalProvider({ children }: { children: React.ReactNode }) {
  const { getAccessToken, authenticated, ready: privyReady } = usePrivy();
  // useSigners() returns a new function every render: keep it in a ref so api/loadSession stay stable
  const { addSigners } = useSigners();
  const addSignersRef = useRef(addSigners);
  addSignersRef.current = addSigners;
  const signerRef = useRef<{ id: string; ready: boolean; wallet: string | null } | null>(null);
  const [session, setSession] = useState<Session>();
  const [selected, setSelected] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview>();
  const [raw, setRaw] = useState<RawRequest[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [owner, setOwner] = useState<{ address: string }>();
  const [activity, setActivity] = useState<Activity[]>([]);
  const [policyUnits, setPolicyUnits] = useState<Partial<Record<Token, TokenPolicy>>>({});
  const [error, setError] = useState<string>();

  /** Owner signing goes through our session signer: add it to the owner's wallet once (Privy shows a prompt). */
  const ensureSigner = useCallback(async () => {
    const sg = signerRef.current;
    if (!sg || sg.ready) return;
    if (!sg.wallet) throw new ApiError("NoWallet", "your Privy wallet isn't ready yet: reload and try again", 400);
    try {
      await addSignersRef.current({ address: sg.wallet, signers: [{ signerId: sg.id, policyIds: [] }] });
    } catch (e) {
      // already added (e.g. on another tab) is fine; anything else means the owner declined or Privy failed
      if (!/already|exist|duplicate/i.test((e as Error).message ?? "")) throw new ApiError("SignerDeclined", `couldn't add notSlack as a signer on your wallet: ${(e as Error).message}`, 400);
    }
    sg.ready = true;
  }, []);

  const api = useCallback(
    async <T,>(action: string, body: Record<string, unknown> = {}): Promise<T> => {
      if (OWNER_SIGNED.has(action)) await ensureSigner();
      const token = await getAccessToken();
      if (!token) throw new ApiError("Unauthorized", "sign in again", 401);
      const res = await fetch(`/api/portal/${action}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as { error?: string; reason?: string; issues?: string[] };
      if (json.error === "SignerNeeded" && signerRef.current && !body.__retried) {
        // the backend says the signer isn't on the wallet yet: add it and try once more
        signerRef.current.ready = false;
        await ensureSigner();
        return api<T>(action, { ...body, __retried: true });
      }
      if (!res.ok) throw new ApiError(json.error ?? "Error", json.reason ?? json.issues?.join("; ") ?? json.error ?? `request failed (${res.status})`, res.status);
      return json as T;
    },
    [getAccessToken, ensureSigner],
  );

  const business = session?.businesses.find((b) => b.id === selected) ?? session?.businesses.find((b) => b.live) ?? session?.businesses[0];
  const live = !!business?.live;

  const loadSession = useCallback(async () => {
    try {
      const s = await api<Session>("session");
      signerRef.current = s.ownerSigner ? { ...s.ownerSigner, wallet: s.user.wallet } : null;
      setSession(s);
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
      setSession({ user: { id: "", email: null, wallet: null }, businesses: [] });
    }
  }, [api]);

  const bid = business?.id;
  const loadBusiness = useCallback(async () => {
    if (!bid || !live) return;
    const [o, r, t, a, p] = await Promise.allSettled([
      api<Overview>("overview", { businessId: bid }),
      api<RawRequest[]>("requests", { businessId: bid }),
      api<{ owner: { address: string }; members: TeamMember[] }>("team", { businessId: bid }),
      api<Activity[]>("activity", { businessId: bid }),
      api<Partial<Record<Token, Omit<TokenPolicy, "token">>>>("policies", { businessId: bid }),
    ]);
    if (o.status === "fulfilled") setOverview(o.value);
    else setError((o.reason as Error).message);
    if (r.status === "fulfilled") setRaw(r.value);
    if (t.status === "fulfilled") {
      setTeam(t.value.members);
      setOwner(t.value.owner);
    }
    if (a.status === "fulfilled") setActivity(a.value);
    if (p.status === "fulfilled") {
      const out: Partial<Record<Token, TokenPolicy>> = {};
      for (const [k, v] of Object.entries(p.value)) if (v) out[k as Token] = { ...(v as Omit<TokenPolicy, "token">), token: k as Token } as TokenPolicy;
      setPolicyUnits(out);
    }
    if (o.status === "fulfilled") setError(undefined);
  }, [api, bid, live]);

  // restore the last business picked on this device
  useEffect(() => {
    try {
      setSelected(localStorage.getItem(STORE_KEY));
    } catch {
      /* private mode */
    }
  }, []);
  useEffect(() => {
    if (privyReady && authenticated) void loadSession();
  }, [privyReady, authenticated, loadSession]);
  useEffect(() => {
    setOverview(undefined);
    setRaw([]);
    setTeam([]);
    setActivity([]);
    void loadBusiness();
    if (!live) return;
    const id = setInterval(() => void loadBusiness(), 15_000);
    return () => clearInterval(id);
  }, [loadBusiness, live]);
  useEffect(() => setConfigured(live), [live]);

  const refresh = useCallback(async () => {
    await loadSession();
    await loadBusiness();
  }, [loadSession, loadBusiness]);

  const bidRef = useRef(bid);
  bidRef.current = bid;
  const act = useCallback(
    async <T,>(action: string, body: Record<string, unknown> = {}) => {
      const out = await api<T>(action, { businessId: bidRef.current, ...body });
      void loadBusiness();
      return out;
    },
    [api, loadBusiness],
  );

  const value = useMemo<PortalState>(() => {
    const prices = overview?.prices ?? { USDC: 1, OpenUSD: 1, ETH: 0 };
    const requests = raw.map(mapRequest);
    const balances: Balance[] = (overview?.tokens ?? []).map((t) => {
      const balance = num(t.balance);
      const usd = balance * (prices[t.token] ?? 0);
      return { token: t.token, balance, usd, spentToday: Math.max(0, num(t.dailyLimit.payments) - num(t.leftToday.payments)), trend: [] };
    });
    const treasuryUsd = balances.reduce((s, b) => s + b.usd, 0);
    // per-token 7-day trend for sparklines, from the same reconstruction
    for (const b of balances) {
      const own = requests.filter((r) => r.token === b.token);
      b.trend = series(b.balance, own, { USDC: 1, OpenUSD: 1, ETH: 1 }, 7).value.map((x) => x.value || b.balance);
    }
    const s7 = series(treasuryUsd, requests, prices, 7), s30 = series(treasuryUsd, requests, prices, 30), s90 = series(treasuryUsd, requests, prices, 90);
    const policies = { ...POLICIES } as Record<Token, TokenPolicy>;
    for (const t of TOKENS) if (policyUnits[t]) policies[t] = policyUnits[t]!;
    const suppliers: Supplier[] = (overview?.suppliers ?? []).map((s) => {
      const tok = (Object.keys(s.monthCap ?? {})[0] as Token | undefined) ?? undefined;
      return { name: s.name, address: s.address, autoPay: s.autoPay, token: tok, monthlyCap: tok ? num(s.monthCap[tok]) : undefined, monthLeft: tok ? num(s.monthLeft[tok]) : undefined };
    });
    const label = (r: string) => (r === "AI_AGENT" ? "AGENT" : r);
    const members: Member[] = [
      ...(owner ? [{ name: business?.role === "owner" ? "You (Owner)" : "Owner", address: owner.address, roles: ["OWNER", "ADMIN"], status: "active" as const }] : []),
      ...team.map((m) => ({ name: m.name, address: m.address, roles: m.kind === "agent" ? (m.roles.includes("AI_AGENT") ? ["AGENT"] : m.roles.map(label)) : m.roles.map(label), status: m.status, email: m.email ?? undefined, kind: m.kind, id: m.id })),
    ];
    return {
      ready: !!session,
      relayer: session?.relayer,
      user: session?.user,
      businesses: session?.businesses ?? [],
      business,
      selectBusiness: (id) => {
        setSelected(id);
        try {
          if (id) localStorage.setItem(STORE_KEY, id);
          else localStorage.removeItem(STORE_KEY);
        } catch {
          /* private mode */
        }
      },
      live,
      isOwner: business?.role === "owner",
      overview,
      balances,
      policies,
      treasuryUsd,
      requests,
      suppliers,
      members,
      team,
      activity,
      flows: { value: { "7D": s7.value, "30D": s30.value, "90D": s90.value }, spend: { "7D": s7.spend, "30D": s30.spend, "90D": s90.spend } },
      error,
      refresh,
      api,
      act,
    };
  }, [session, business, live, overview, raw, team, owner, activity, policyUnits, error, refresh, api, act]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePortal() {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePortal outside PortalProvider");
  return v;
}

export const short = (a?: string | null) => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : (a ?? ""));
