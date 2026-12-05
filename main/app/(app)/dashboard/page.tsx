"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { InteractiveAreaChart } from "@/components/ui/interactive-area-chart";
import {
  ONBOARDING,
  BALANCES,
  POLICIES,
  REQUESTS,
  flowSeries,
  type TreasuryRequest,
} from "../../lib/treasury-data";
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

/* Getting-started ring (onboarding progress) */
function GettingStarted() {
  const pct = (ONBOARDING.done / ONBOARDING.total) * 100;
  const r = 20;
  const circ = 2 * Math.PI * r;
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-[17px] font-semibold text-ink">Getting started</h2>
          <p className="mt-1 text-[14px] text-ink-muted">
            Your treasury is live and fully configured.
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
            {ONBOARDING.done}/{ONBOARDING.total}
          </text>
        </svg>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-hairline pt-3">
        <button className="flex items-center gap-1 text-[13px] text-ink-muted hover:text-ink">
          Completed items <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button className="text-[13px] text-indigo hover:underline">View readBack report</button>
      </div>
    </Card>
  );
}

/* AI recap strip */
function Recap() {
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-[14px] font-semibold text-indigo">
        <Sparkles className="h-4 w-4" /> This week in your treasury
        <span className="font-normal text-ink-subtle">Dec 1–6</span>
      </p>
      <button className="mt-3 flex w-full items-center justify-between rounded-lg border border-hairline bg-[#faf9f8] p-3 text-left hover:border-hairline-strong">
        <span className="text-[14px] leading-relaxed text-ink-muted">
          8 payments cleared, 1 large payment is in its 24-hour window, and the
          Risk Agent flagged 0 supplier changes. See what&apos;s coming up.
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" />
      </button>
    </Card>
  );
}

/* Guardrail bars — daily limits per bucket (from token_policy + spentToday) */
function Guardrails() {
  const rows = BALANCES.map((b) => {
    const limit = POLICIES[b.token].dailyLimit;
    const spent = b.spentToday;
    return { token: b.token, spent, limit, pct: Math.min(100, (spent / limit) * 100) };
  });
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-[17px] font-semibold text-ink">
          Daily guardrails <span className="font-normal text-ink-subtle">· Dec 6</span>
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

export default function DashboardPage() {
  const trackingData = {
    "7D": flowSeries(7, 68000, 1200, 2600, 11),
    "30D": flowSeries(30, 20000, 900, 2600, 11),
    "90D": flowSeries(90, 6000, 400, 2200, 11),
  };
  const spendData = {
    "7D": flowSeries(7, 900, 140, 260, 5),
    "30D": flowSeries(30, 400, 120, 260, 5),
    "90D": flowSeries(90, 120, 40, 200, 5),
  };

  return (
    <>
      <AppTopbar greeting="Hello, Arjun" />
      <div className="grid gap-5 p-5 md:grid-cols-2 md:p-8 xl:grid-cols-[1fr_1.1fr]">
        {/* left column */}
        <div className="flex flex-col gap-5">
          <GettingStarted />
          <Recap />
          <Guardrails />
        </div>

        {/* right column */}
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-semibold text-ink">Treasury tracking</h2>
              <span className="rounded-md border border-hairline px-2 py-1 font-mono text-[11px] text-ink-muted">
                30 days
              </span>
            </div>
            <p className="mt-1 text-[13px] text-ink-muted">
              Net value across USDC · OpenUSD · ETH
            </p>
            <div className="mt-4 h-[200px]">
              <InteractiveAreaChart data={trackingData} />
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-semibold text-ink">
                Spending <span className="font-normal text-ink-subtle">this month</span>
              </h2>
              <span className="rounded-md border border-hairline px-2 py-1 font-mono text-[11px] text-ink-muted">
                vs last month
              </span>
            </div>
            <div className="mt-4 h-[200px]">
              <InteractiveAreaChart data={spendData} />
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-semibold text-ink">Recent requests</h2>
              <a href="/requests" className="flex items-center gap-1 text-[13px] text-indigo hover:underline">
                View all <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
            <div className="mt-3">
              {REQUESTS.slice(0, 5).map((r) => (
                <RequestRow key={r.id} r={r} />
              ))}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
