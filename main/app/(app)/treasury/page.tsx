"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { InteractiveAreaChart } from "@/components/ui/interactive-area-chart";
import { type Balance, type TokenPolicy } from "../../lib/treasury-data";
import { usePortal } from "../../lib/portal";
import { NotLive } from "../../components/app/NotLive";
import { NewRequestButton } from "../../components/app/NewRequest";
import { Download } from "lucide-react";

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-hairline bg-white ${className}`}>{children}</section>;
}

/** tiny inline sparkline */
function Spark({ data, up }: { data: number[]; up: boolean }) {
  const w = 80, h = 28;
  if (data.length < 2) return <svg width={w} height={h} className="shrink-0" aria-hidden />;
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

function TokenRow({ b, policy }: { b: Balance; policy: TokenPolicy }) {
  const up = b.trend[b.trend.length - 1] >= b.trend[0];
  const mark = TOKEN_MARK[b.token];
  const limit = policy.dailyLimit;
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
  const { live, balances, policies, treasuryUsd, flows, overview, requests } = usePortal();
  const data = flows.value;
  const TREASURY_USD = treasuryUsd;
  const assetsPct = balances.map((b) => ({
    token: b.token,
    pct: TREASURY_USD > 0 ? (b.usd / TREASURY_USD) * 100 : 0,
    tint: TOKEN_MARK[b.token].tint,
  }));
  const pendingOut = requests.filter((r) => r.status === "APPROVING" || r.status === "TIMELOCK" || r.status === "NEW");
  const liabilities = pendingOut.reduce((s, r) => s + r.amount * (overview?.prices[r.token] ?? 1), 0);
  function exportCsv() {
    const rows = [["id", "fn", "status", "amount", "token", "supplier", "requester", "createdAt"], ...requests.map((r) => [r.uuid ?? r.id, r.fn, r.status, r.amount, r.token, r.supplier, r.requester, r.createdAt])];
    const blob = new Blob([rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${overview?.business ?? "treasury"}-requests.csv`;
    a.click();
  }
  if (!live)
    return (
      <>
        <AppTopbar greeting="Treasury" />
        <NotLive />
      </>
    );

  return (
    <>
      <AppTopbar
        greeting="Treasury"
        action={<NewRequestButton />}
      />
      <div className="grid gap-5 p-5 md:p-8 xl:grid-cols-[1.6fr_1fr]">
        {/* main column */}
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <h2 className="eyebrow mb-3 text-ink-subtle">Total treasury value</h2>
            <InteractiveAreaChart data={data} height={260} title="Treasury value" />
          </Card>

          <Card className="p-5">
            <h2 className="mb-1 text-[17px] font-semibold text-ink">Balances by token</h2>
            <p className="mb-3 text-[13px] text-ink-muted">
              Only USDC, OpenUSD and ETH are enabled on this vault.
            </p>
            {balances.map((b) => (
              <TokenRow key={b.token} b={b} policy={policies[b.token]} />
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
                <span className="tabular text-ink" title="Requested but not yet paid">${liabilities.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
              </div>
            </div>
            <button onClick={exportCsv} className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-hairline py-2 font-mono text-[12px] uppercase tracking-wide text-ink hover:border-ink">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </Card>

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">Time lock</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
              Large payments and config changes clear after{" "}
              <span className="font-medium text-ink">{overview?.timeLock.text ?? "the time lock"}</span>, giving
              vetoers a window to cancel.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
