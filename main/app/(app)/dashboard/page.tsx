"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { InteractiveAreaChart } from "@/components/ui/interactive-area-chart";
import { useState } from "react";
import { type TreasuryRequest } from "../../lib/treasury-data";
import { usePortal } from "../../lib/portal";
import { NotLive } from "../../components/app/NotLive";
import {
  Sparkles,
  ChevronRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  XCircle,
} from "lucide-react";

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-hairline bg-white ${className}`}>
      {children}
    </section>
  );
}

/* Getting-started ring: the business's on-chain read-back */
function GettingStarted() {
  const { business, overview, isOwner, act } = usePortal();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const funded = (overview?.tokens ?? []).some((t) => Number(t.balance.replace(/,/g, "")) > 0);
  const total = 9;
  const done = business?.live ? (funded ? 9 : 8) : 0;
  const pct = (done / total) * 100;
  const r = 20;
  const circ = 2 * Math.PI * r;
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-[17px] font-semibold text-ink">Getting started</h2>
          <p className="mt-1 text-[14px] text-ink-muted">
            {funded ? "Your treasury is live and funded." : "Your treasury is live. Fund the vault to start paying."}
          </p>
        </div>
        <svg width="52" height="52" viewBox="0 0 52 52" className="shrink-0">
          <circle cx="26" cy="26" r={r} fill="none" stroke="var(--hairline)" strokeWidth="4" />
          <circle
            cx="26" cy="26" r={r} fill="none" stroke="#15803d" strokeWidth="4"
            strokeLinecap="round" strokeDasharray={circ}
            strokeDashoffset={circ - (pct / 100) * circ}
            transform="rotate(-90 26 26)"
          />
          <text x="26" y="30" textAnchor="middle" className="fill-ink font-mono text-[11px] font-bold">
            {done}/{total}
          </text>
        </svg>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-hairline pt-3">
        {isOwner && !funded ? (
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setMsg((await act<{ next: string }>("faucet")).next);
              } catch (e) {
                setMsg((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
            className="flex items-center gap-1 text-[13px] text-indigo hover:underline disabled:opacity-50"
          >
            {busy ? "Funding…" : "Add testnet funds"} <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <span className="font-mono text-[11px] text-ink-subtle">{msg ?? `vault ${overview?.vault.slice(0, 10) ?? ""}…`}</span>
        )}
        <a href="/configure" className="text-[13px] text-indigo hover:underline">View read-back report</a>
      </div>
      {msg && isOwner && !funded && <p className="mt-2 text-[12px] text-ink-muted">{msg}</p>}
    </Card>
  );
}

/* Recap strip: what happened this week, from the request table */
function Recap() {
  const { requests, overview } = usePortal();
  const week = requests.filter((r) => Date.now() - new Date(r.createdAt).getTime() < 7 * 86_400_000);
  const cleared = week.filter((r) => r.status === "COMPLETED").length;
  const windowed = requests.filter((r) => r.status === "TIMELOCK").length;
  const waiting = requests.filter((r) => r.status === "APPROVING" || r.status === "NEW").length;
  const failed = week.filter((r) => r.status === "FAILED").length;
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-[14px] font-semibold text-indigo">
        <Sparkles className="h-4 w-4" /> This week in your treasury
        <span className="font-normal text-ink-subtle">last 7 days</span>
      </p>
      <a href="/requests" className="mt-3 flex w-full items-center justify-between rounded-lg border border-hairline bg-[#faf9f8] p-3 text-left hover:border-hairline-strong">
        <span className="text-[14px] leading-relaxed text-ink-muted">
          {cleared} request{cleared === 1 ? "" : "s"} cleared, {waiting} waiting for an approver, {windowed} in the veto window
          {failed ? `, ${failed} refused by the vault` : ""}.
          {overview?.paused ? " The vault is paused." : ""}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" />
      </a>
    </Card>
  );
}

/* Guardrail bars — daily limits per bucket (from token_policy + spentToday) */
function Guardrails() {
  const { balances, policies } = usePortal();
  const rows = balances.map((b) => {
    const limit = policies[b.token].dailyLimit || 1;
    const spent = b.spentToday;
    return { token: b.token, spent, limit, pct: Math.min(100, (spent / limit) * 100) };
  });
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-[17px] font-semibold text-ink">
          Daily guardrails <span className="font-normal text-ink-subtle">· today (UTC)</span>
        </h2>
        <span className="eyebrow text-ink-subtle">On-chain enforced</span>
      </div>
      <div className="mt-5 space-y-5">
        {rows.map((r) => (
          <div key={r.token}>
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-medium text-ink">{r.token}</span>
              <span className="tabular text-ink-muted">
                {r.spent.toLocaleString()} / {r.limit.toLocaleString()} spent today
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#eceae7]">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${r.pct}%`,
                  background: r.pct > 80 ? "#b45309" : "#15803d",
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

const STATUS_ICON: Record<string, React.ReactNode> = {
  COMPLETED: <CheckCircle2 className="h-4 w-4 text-[#15803d]" />,
  APPROVING: <Clock className="h-4 w-4 text-[#b45309]" />,
  TIMELOCK: <Clock className="h-4 w-4 text-indigo" />,
  FAILED: <XCircle className="h-4 w-4 text-[#b91c1c]" />,
  NEW: <Clock className="h-4 w-4 text-ink-subtle" />,
  CANCELLED: <XCircle className="h-4 w-4 text-ink-subtle" />,
};

function RequestRow({ r }: { r: TreasuryRequest }) {
  return (
    <div className="flex items-center justify-between border-b border-hairline/70 py-2.5 last:border-0">
      <span className="flex items-center gap-2.5">
        {STATUS_ICON[r.status]}
        <span className="flex flex-col leading-tight">
          <span className="text-[13.5px] font-medium text-ink">{r.supplier}</span>
          <span className="font-mono text-[11px] text-ink-subtle">
            {r.fn} · {r.requester}
          </span>
        </span>
      </span>
      <span className="flex items-center gap-1 text-[13.5px] font-medium text-ink">
        <span className="tabular">{r.amount.toLocaleString()}</span>
        <span className="font-mono text-[11px] text-ink-subtle">{r.token}</span>
      </span>
    </div>
  );
}

const TONE_DOT: Record<string, string> = { ok: "#15803d", refused: "#b91c1c", pending: "#b45309", info: "#8a8798" };

/** What people and agents did, including the attempts the rules refused. */
function ActivityFeed() {
  const { activity } = usePortal();
  const [all, setAll] = useState(false);
  const rows = all ? activity : activity.slice(0, 12);
  const refused = activity.filter((a) => a.tone === "refused").length;
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-[17px] font-semibold text-ink">Activity</h2>
        <span className="font-mono text-[11px] text-ink-subtle">
          {activity.length} events{refused ? ` · ${refused} refused` : ""}
        </span>
      </div>
      <p className="mt-1 text-[12.5px] text-ink-muted">Requests, approvals, vetoes, on-chain results, and every attempt the rules refused.</p>
      <ul className="mt-3 divide-y divide-hairline/70">
        {rows.map((a, i) => (
          <li key={`${a.at}-${i}`} className="flex items-start gap-2.5 py-2">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_DOT[a.tone] ?? TONE_DOT.info }} />
            <span className="min-w-0 flex-1 text-[13px] leading-snug text-ink">{a.text}</span>
            <span className="shrink-0 font-mono text-[10.5px] text-ink-subtle">
              {new Date(a.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            </span>
          </li>
        ))}
        {activity.length === 0 && <li className="py-6 text-center text-[13px] text-ink-muted">Nothing yet.</li>}
      </ul>
      {activity.length > 12 && (
        <button onClick={() => setAll((v) => !v)} className="mt-2 text-[12.5px] text-indigo hover:underline">
          {all ? "Show less" : `Show all ${activity.length}`}
        </button>
      )}
    </Card>
  );
}

export default function DashboardPage() {
  const { live, flows, requests, user } = usePortal();
  const trackingData = flows.value;
  const spendData = flows.spend;
  const hello = user?.email ? `Hello, ${user.email.split("@")[0]}` : "Hello";
  if (!live)
    return (
      <>
        <AppTopbar greeting={hello} />
        <NotLive />
      </>
    );

  return (
    <>
      <AppTopbar greeting={hello} />
      <div className="grid gap-5 p-5 md:grid-cols-2 md:p-8 xl:grid-cols-[1fr_1.1fr]">
        {/* left column */}
        <div className="flex flex-col gap-5">
          <GettingStarted />
          <Recap />
          <ActivityFeed />
          <Guardrails />
        </div>

        {/* right column */}
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <h2 className="eyebrow mb-3 text-ink-subtle">Treasury tracking · USDC · OpenUSD · ETH</h2>
            <InteractiveAreaChart data={trackingData} height={200} title="Net value" />
          </Card>

          <Card className="p-5">
            <h2 className="eyebrow mb-3 text-ink-subtle">Spending</h2>
            <InteractiveAreaChart data={spendData} height={200} title="Spent" />
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-semibold text-ink">Recent requests</h2>
              <a href="/requests" className="flex items-center gap-1 text-[13px] text-indigo hover:underline">
                View all <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
            <div className="mt-3">
              {requests.slice(0, 5).map((r) => (
                <RequestRow key={r.id} r={r} />
              ))}
              {requests.length === 0 && <p className="py-6 text-center text-[13px] text-ink-muted">No requests yet. Ask from Slack, an agent, or the Requests page.</p>}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
