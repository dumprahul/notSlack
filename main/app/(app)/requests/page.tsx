"use client";

import { useEffect, useState } from "react";
import { AppTopbar } from "../../components/app/AppTopbar";
import { REQUESTS, type TreasuryRequest, type RequestStatus } from "../../lib/treasury-data";
import {
  CheckCircle2,
  Clock,
  XCircle,
  Lock,
  Check,
  X,
  Ban,
  Filter,
  ArrowUpDown,
} from "lucide-react";

const STATUS_STYLE: Record<RequestStatus, { bg: string; fg: string; label: string; icon: React.ReactNode }> = {
  COMPLETED: { bg: "#e7f6ec", fg: "#15803d", label: "Completed", icon: <CheckCircle2 className="h-3 w-3" /> },
  APPROVING: { bg: "#fdf1e3", fg: "#b45309", label: "Approving", icon: <Clock className="h-3 w-3" /> },
  TIMELOCK: { bg: "#ecebff", fg: "#4f46ff", label: "Time lock", icon: <Lock className="h-3 w-3" /> },
  NEW: { bg: "#efefec", fg: "#5c5c5c", label: "New", icon: <Clock className="h-3 w-3" /> },
  FAILED: { bg: "#fdeaea", fg: "#b91c1c", label: "Failed", icon: <XCircle className="h-3 w-3" /> },
  CANCELLED: { bg: "#efefec", fg: "#86857f", label: "Cancelled", icon: <X className="h-3 w-3" /> },
};

function StatusChip({ status }: { status: RequestStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium"
      style={{ background: s.bg, color: s.fg }}
    >
      {s.icon}
      {s.label}
    </span>
  );
}

function Countdown({ releaseAt }: { releaseAt?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!releaseAt) return;
    // client-only clock read; deferred to mount so static prerender is safe
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [releaseAt]);

  if (!releaseAt) return <span className="text-ink-subtle">—</span>;
  if (now === null) return <span className="text-ink-subtle">—</span>;
  const ms = new Date(releaseAt).getTime() - now;
  if (ms <= 0) return <span className="text-[#15803d]">Ready to release</span>;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return <span className="tabular font-mono text-[12px] text-indigo">{h}h {m}m left</span>;
}

const FILTERS = ["All", "Pending", "Time lock", "Completed", "Failed"] as const;

export default function RequestsPage() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");

  const rows = REQUESTS.filter((r) => {
    if (filter === "All") return true;
    if (filter === "Pending") return r.status === "APPROVING" || r.status === "NEW";
    if (filter === "Time lock") return r.status === "TIMELOCK";
    if (filter === "Completed") return r.status === "COMPLETED";
    if (filter === "Failed") return r.status === "FAILED" || r.status === "CANCELLED";
    return true;
  });

  return (
    <>
      <AppTopbar greeting="Requests" />
      <div className="p-5 md:p-8">
        {/* filter + sort bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter requests">
            {FILTERS.map((f) => (
              <button
                key={f}
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={`rounded-lg px-3 py-1.5 text-[13px] transition-colors ${
                  filter === f
                    ? "bg-ink font-medium text-paper"
                    : "border border-hairline bg-white text-ink-muted hover:border-hairline-strong"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <button className="flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-1.5 font-mono text-[12px] text-ink-muted hover:border-hairline-strong">
              <Filter className="h-3.5 w-3.5" /> Filter
            </button>
            <button className="flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-1.5 font-mono text-[12px] text-ink-muted hover:border-hairline-strong">
              <ArrowUpDown className="h-3.5 w-3.5" /> Sort
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-hairline bg-white">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13px] text-ink-muted">
            <span>{rows.length} requests</span>
            <span className="font-mono text-[11px]">Live from the request table</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-hairline text-ink-subtle">
                  {["ID", "Function", "Supplier", "Amount", "Requester", "Status", "Release", "Actions"].map((h) => (
                    <th key={h} className="px-4 py-2.5 font-mono text-[11px] font-normal uppercase tracking-wide">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: TreasuryRequest) => {
                  const pending = r.status === "APPROVING" || r.status === "NEW";
                  const timelock = r.status === "TIMELOCK";
                  return (
                    <tr key={r.id} className="border-b border-hairline/70 hover:bg-black/[0.02]">
                      <td className="px-4 py-3 font-mono text-[12px] text-ink-muted">{r.id}</td>
                      <td className="px-4 py-3">
                        <span className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[11px] text-ink">
                          {r.fn}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium text-ink">{r.supplier}</td>
                      <td className="tabular px-4 py-3 text-ink">
                        {r.amount.toLocaleString()}{" "}
                        <span className="font-mono text-[11px] text-ink-subtle">{r.token}</span>
                      </td>
                      <td className="px-4 py-3 text-ink-muted">{r.requester}</td>
                      <td className="px-4 py-3"><StatusChip status={r.status} /></td>
                      <td className="px-4 py-3"><Countdown releaseAt={timelock ? r.releaseAt : undefined} /></td>
                      <td className="px-4 py-3">
                        {pending ? (
                          <span className="flex gap-1.5">
                            <button aria-label="Approve" className="grid h-7 w-7 place-items-center rounded-md bg-[#15803d] text-white hover:opacity-90">
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button aria-label="Reject" className="grid h-7 w-7 place-items-center rounded-md border border-hairline-strong text-ink-muted hover:bg-black/5">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        ) : timelock ? (
                          <button className="flex items-center gap-1 rounded-md border border-[#b91c1c]/40 px-2 py-1 font-mono text-[11px] text-[#b91c1c] hover:bg-[#fdeaea]">
                            <Ban className="h-3 w-3" /> Veto
                          </button>
                        ) : r.error ? (
                          <span className="font-mono text-[11px] text-[#b91c1c]">{r.error}</span>
                        ) : (
                          <span className="text-ink-subtle">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && (
            <div className="px-4 py-12 text-center text-[13px] text-ink-muted">
              No requests match this filter.
            </div>
          )}
        </div>
      </div>
    </>
  );
}
