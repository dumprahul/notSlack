"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { InteractiveAreaChart } from "@/components/ui/interactive-area-chart";
import { AnimatedNumber } from "@/components/ui/animated-number";
import {
  BALANCES,
  POLICIES,
  TREASURY_USD,
  flowSeries,
  type Balance,
} from "../../lib/treasury-data";
import { ArrowUpRight, Download } from "lucide-react";

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-hairline bg-white ${className}`}>{children}</section>;
}

/** tiny inline sparkline */
function Spark({ data, up }: { data: number[]; up: boolean }) {
  const w = 80, h = 28;
  const min = Math.min(...data), max = Math.max(...data);
  const span = max - min || 1;
  const pts = data
    .map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / span) * h}`)
    .join(" ");
  return (
    <svg width={w} height={h} className="shrink-0" aria-hidden>
      <polyline
        points={pts}
        fill="none"
        stroke={up ? "#15803d" : "#b91c1c"}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const TOKEN_MARK: Record<string, { glyph: string; tint: string }> = {
  USDC: { glyph: "$", tint: "#2775ca" },
  OpenUSD: { glyph: "◎", tint: "#4f46ff" },
  ETH: { glyph: "Ξ", tint: "#627eea" },
};

function TokenRow({ b }: { b: Balance }) {
  const up = b.trend[b.trend.length - 1] >= b.trend[0];
  const mark = TOKEN_MARK[b.token];
  const limit = POLICIES[b.token].dailyLimit;
  return (
    <div className="flex items-center gap-4 border-b border-hairline/70 py-4 last:border-0">
      <span
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[15px] font-bold text-white"
        style={{ background: mark.tint }}
      >
        {mark.glyph}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="text-[14px] font-medium text-ink">{b.token}</span>
        <span className="font-mono text-[11px] text-ink-subtle">
          {b.spentToday.toLocaleString()} / {limit.toLocaleString()} spent today
        </span>
      </span>
      <Spark data={b.trend} up={up} />
      <span className="ml-auto flex flex-col items-end leading-tight">
        <span className="tabular text-[14px] font-semibold text-ink">
          {b.balance.toLocaleString(undefined, { maximumFractionDigits: b.token === "ETH" ? 2 : 0 })}{" "}
          <span className="text-[11px] font-normal text-ink-subtle">{b.token}</span>
        </span>
        <span className="tabular font-mono text-[11px] text-ink-subtle">
          ${b.usd.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </span>
      </span>
    </div>
  );
}

export default function TreasuryPage() {
  const data = {
    "7D": flowSeries(7, 68000, 1400, 2200, 3),
    "30D": flowSeries(30, 20000, 1200, 2600, 3),
    "90D": flowSeries(90, 5000, 500, 2400, 3),
  };
  const assetsPct = BALANCES.map((b) => ({
    token: b.token,
    pct: (b.usd / TREASURY_USD) * 100,
    tint: TOKEN_MARK[b.token].tint,
  }));

  return (
    <>
      <AppTopbar
        greeting="Treasury"
        action={
          <button className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
            <ArrowUpRight className="h-3.5 w-3.5" /> New payment
          </button>
        }
      />
      <div className="grid gap-5 p-5 md:p-8 xl:grid-cols-[1.6fr_1fr]">
        {/* main column */}
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <p className="flex items-center gap-1.5 text-[13px] text-ink-muted">
              Total treasury value
            </p>
            <div className="mt-1 flex items-baseline gap-3">
              <span className="font-serif text-4xl tracking-[-0.01em] text-ink">
                <AnimatedNumber value={TREASURY_USD} prefix="$" decimals={2} />
              </span>
              <span className="flex items-center gap-1 text-[14px] font-medium text-[#15803d]">
                <ArrowUpRight className="h-4 w-4" /> +$8,340 · 30d
              </span>
            </div>
            <div className="mt-4 h-[260px]">
              <InteractiveAreaChart data={data} />
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="mb-1 text-[17px] font-semibold text-ink">Balances by token</h2>
            <p className="mb-3 text-[13px] text-ink-muted">
              Only USDC, OpenUSD and ETH are enabled on this vault.
            </p>
            {BALANCES.map((b) => (
              <TokenRow key={b.token} b={b} />
            ))}
          </Card>
        </div>

        {/* summary sidebar */}
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <h2 className="text-[17px] font-semibold text-ink">Summary</h2>
            <p className="mt-4 text-[13px] text-ink-muted">Assets</p>
            <p className="tabular mt-1 font-serif text-2xl text-ink">
              ${TREASURY_USD.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </p>
            {/* split bar */}
            <div className="mt-3 flex h-2.5 overflow-hidden rounded-full">
              {assetsPct.map((a) => (
                <div key={a.token} style={{ width: `${a.pct}%`, background: a.tint }} />
              ))}
            </div>
            <div className="mt-4 space-y-2.5">
              {assetsPct.map((a) => (
                <div key={a.token} className="flex items-center justify-between text-[13px]">
                  <span className="flex items-center gap-2 text-ink-muted">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: a.tint }} />
                    {a.token}
                  </span>
                  <span className="tabular text-ink">{a.pct.toFixed(1)}%</span>
                </div>
              ))}
            </div>
            <div className="mt-5 border-t border-hairline pt-4">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-ink-muted">Liabilities</span>
                <span className="tabular text-ink">$0.00</span>
              </div>
            </div>
            <button className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-hairline py-2 font-mono text-[12px] uppercase tracking-wide text-ink hover:border-ink">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </Card>

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">Time lock</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
              Large payments and config changes clear after{" "}
              <span className="font-medium text-ink">24 hours</span>, giving
              vetoers a window to cancel.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
