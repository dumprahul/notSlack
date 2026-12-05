"use client";

import {
  Home,
  Wallet,
  ArrowLeftRight,
  CheckSquare,
  Bot,
  Activity,
  Search,
  PanelLeft,
  Plus,
  ChevronUp,
  ChevronDown,
  MoreHorizontal,
  Building2,
  ArrowUp,
} from "lucide-react";

type Row = {
  supplier: string;
  mark: string;
  token: string;
  amount: string;
  requested: string;
  approver: string;
  status: "Approved" | "Pending" | "Auto";
};

const ROWS: Row[] = [
  { supplier: "Vercel", mark: "▲", token: "USDC", amount: "4,200.00", requested: "Priya N.", approver: "Rahul M.", status: "Approved" },
  { supplier: "AWS", mark: "☁", token: "USDC", amount: "18,940.50", requested: "Ops Agent", approver: "Auto · 24h", status: "Auto" },
  { supplier: "Linear", mark: "◣", token: "USDC", amount: "960.00", requested: "Dev Team", approver: "Rahul M.", status: "Approved" },
  { supplier: "Notion", mark: "◆", token: "USDT", amount: "1,440.00", requested: "Priya N.", approver: "—", status: "Pending" },
  { supplier: "Figma", mark: "✦", token: "USDC", amount: "2,160.00", requested: "Design", approver: "Rahul M.", status: "Approved" },
  { supplier: "Datadog", mark: "◎", token: "USDC", amount: "7,500.00", requested: "Ops Agent", approver: "Auto · 24h", status: "Auto" },
  { supplier: "Stripe", mark: "⎔", token: "ETH", amount: "1.85", requested: "Finance", approver: "Rahul M.", status: "Approved" },
  { supplier: "Alchemy", mark: "⬡", token: "USDC", amount: "3,300.00", requested: "Dev Team", approver: "—", status: "Pending" },
];

const NAV = [
  { icon: Home, label: "Home" },
  { icon: Wallet, label: "Treasury", active: true },
  { icon: ArrowLeftRight, label: "Payments" },
  { icon: ArrowLeftRight, label: "Swaps" },
  { icon: CheckSquare, label: "Approvals" },
  { icon: Bot, label: "Agents" },
  { icon: Activity, label: "Activity" },
];

function StatusChip({ status }: { status: Row["status"] }) {
  const map = {
    Approved: "bg-[#e7f6ec] text-[#15803d]",
    Pending: "bg-[#fdf1e3] text-[#b45309]",
    Auto: "bg-[#ecebff] text-[#4f46ff]",
  } as const;
  const dot = { Approved: "✓", Pending: "○", Auto: "⟳" } as const;
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${map[status]}`}>
      <span className="text-[9px]">{dot[status]}</span>
      {status}
    </span>
  );
}

export function DashboardMock() {
  return (
    <div className="relative overflow-hidden rounded-xl border border-hairline-strong bg-white shadow-[0_24px_80px_-20px_rgba(10,10,10,0.25)]">
      {/* titlebar */}
      <div className="flex items-center gap-2 border-b border-hairline bg-[#faf9f8] px-4 py-2.5">
        <span className="flex gap-1.5">
          <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
          <span className="h-3 w-3 rounded-full bg-[#febc2e]" />
          <span className="h-3 w-3 rounded-full bg-[#28c840]" />
        </span>
        <span className="mx-auto font-mono text-[12px] text-ink-subtle">notSlack</span>
      </div>

      <div className="flex min-h-[420px]">
        {/* sidebar */}
        <aside className="hidden w-52 shrink-0 border-r border-hairline bg-[#faf9f8] p-3 sm:block">
          <div className="mb-3 flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-black/5">
            <span className="flex items-center gap-2">
              <span className="grid h-5 w-5 place-items-center rounded bg-ink text-[10px] font-bold text-white">nS</span>
              <span className="text-sm font-medium text-ink">Northwind</span>
              <ChevronDown className="h-3.5 w-3.5 text-ink-subtle" />
            </span>
          </div>
          <div className="mb-4 flex items-center gap-1.5 px-2 text-ink-subtle">
            <Search className="h-3.5 w-3.5" />
            <PanelLeft className="h-3.5 w-3.5" />
          </div>
          <p className="px-2 pb-1 font-mono text-[10px] uppercase tracking-wider text-ink-subtle">Workspace</p>
          <nav className="flex flex-col gap-0.5">
            {NAV.map((n) => (
              <span
                key={n.label}
                className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] ${
                  n.active ? "bg-black/[0.06] font-medium text-ink" : "text-ink-muted"
                }`}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </span>
            ))}
          </nav>
        </aside>

        {/* main */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
            <span className="flex items-center gap-2 text-[15px] font-medium text-ink">
              <Wallet className="h-4 w-4" /> Treasury
            </span>
            <span className="flex items-center gap-1.5">
              <button className="flex items-center gap-1 rounded-md bg-indigo px-2.5 py-1.5 text-[12px] font-medium text-white">
                <Plus className="h-3.5 w-3.5" /> New payment
              </button>
              <span className="flex rounded-md border border-hairline">
                <span className="grid h-7 w-7 place-items-center"><ChevronUp className="h-3.5 w-3.5 text-ink-subtle" /></span>
                <span className="grid h-7 w-7 place-items-center"><ChevronDown className="h-3.5 w-3.5 text-ink-subtle" /></span>
              </span>
              <span className="grid h-7 w-7 place-items-center rounded-md border border-hairline"><MoreHorizontal className="h-3.5 w-3.5 text-ink-subtle" /></span>
            </span>
          </div>

          <div className="flex items-center justify-between px-4 py-2.5 text-[13px] text-ink-muted">
            <span className="flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5" /> All payments · 8
            </span>
            <span className="flex gap-4 font-mono text-[12px]">
              <span>Filter</span><span>Sort</span><span>Options</span>
            </span>
          </div>

          {/* table */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead>
                <tr className="border-y border-hairline text-ink-subtle">
                  <th className="py-2 pl-4 pr-2 font-mono text-[11px] font-normal uppercase tracking-wide">Supplier</th>
                  <th className="px-2 font-mono text-[11px] font-normal uppercase tracking-wide">Token</th>
                  <th className="px-2 font-mono text-[11px] font-normal uppercase tracking-wide">Amount</th>
                  <th className="px-2 font-mono text-[11px] font-normal uppercase tracking-wide">Requested by</th>
                  <th className="px-2 font-mono text-[11px] font-normal uppercase tracking-wide">Approver</th>
                  <th className="px-2 font-mono text-[11px] font-normal uppercase tracking-wide">Status</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r) => (
                  <tr key={r.supplier} className="border-b border-hairline/70 hover:bg-black/[0.02]">
                    <td className="py-2.5 pl-4 pr-2">
                      <span className="flex items-center gap-2 font-medium text-ink">
                        <span className="grid h-5 w-5 place-items-center rounded bg-[#f0eff2] text-[11px]">{r.mark}</span>
                        {r.supplier}
                      </span>
                    </td>
                    <td className="px-2 text-ink-muted">
                      <span className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[11px]">{r.token}</span>
                    </td>
                    <td className="tabular px-2 text-ink">{r.amount}</td>
                    <td className="px-2 text-ink-muted">{r.requested}</td>
                    <td className="px-2 text-ink-muted">{r.approver}</td>
                    <td className="px-2"><StatusChip status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* AI chat popup */}
      <div className="absolute bottom-4 right-4 w-[300px] overflow-hidden rounded-lg border border-hairline-strong bg-white shadow-[0_16px_48px_-12px_rgba(10,10,10,0.3)]">
        <div className="flex items-center gap-2 border-b border-hairline bg-[#faf9f8] px-3 py-2">
          <span className="flex gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
          </span>
          <span className="ml-1 flex items-center gap-1 rounded bg-black/5 px-1.5 py-0.5 text-[11px] font-medium text-ink">
            <Bot className="h-3 w-3 text-indigo" /> AI Operator
          </span>
        </div>
        <div className="p-3">
          <p className="rounded-md bg-[#f6f5f4] p-2.5 text-[12px] leading-relaxed text-ink">
            Pay the November AWS invoice from the ops budget, and flag it if it
            exceeds the monthly cap.
          </p>
          <div className="mt-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-mono text-[10px] text-ink-subtle">
              <span className="rounded border border-hairline px-1.5 py-0.5">~/treasury</span>
              <span className="rounded border border-hairline px-1.5 py-0.5">ops</span>
            </span>
            <button aria-label="Send" className="grid h-7 w-7 place-items-center rounded-full bg-indigo text-white">
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
