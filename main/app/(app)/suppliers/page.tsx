"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { SUPPLIERS, type Supplier } from "../../lib/treasury-data";
import { Plus, Building2, Check, X } from "lucide-react";

function usd(n?: number) {
  return n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function Row({ s }: { s: Supplier }) {
  const used = s.monthlyCap && s.monthLeft != null ? s.monthlyCap - s.monthLeft : 0;
  const pct = s.monthlyCap ? Math.min(100, (used / s.monthlyCap) * 100) : 0;
  return (
    <div className="flex items-center gap-4 border-b border-hairline/70 px-4 py-3.5 last:border-0 hover:bg-black/[0.02]">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#f0eff2] text-ink">
        <Building2 className="h-4 w-4" />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="text-[14px] font-medium text-ink">{s.name}</span>
        <span className="font-mono text-[11px] text-ink-subtle">{s.address}</span>
      </span>

      <span className="ml-4 hidden w-56 sm:block">
        {s.autoPay && s.monthlyCap ? (
          <>
            <div className="flex items-center justify-between text-[11px] text-ink-muted">
              <span>{usd(s.monthLeft)} left</span>
              <span className="tabular">{usd(s.monthlyCap)}/mo</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#eceae7]">
              <div
                className="h-full rounded-full"
                style={{ width: `${pct}%`, background: pct > 85 ? "#b45309" : "#4f46ff" }}
              />
            </div>
          </>
        ) : (
          <span className="font-mono text-[11px] text-ink-subtle">Manual approval only</span>
        )}
      </span>

      <span className="ml-auto">
        {s.autoPay ? (
          <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ background: "#ecebff", color: "#4f46ff" }}>
            <Check className="h-3 w-3" /> Auto-pay
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded bg-[#efefec] px-1.5 py-0.5 text-[11px] font-medium text-ink-subtle">
            <X className="h-3 w-3" /> Off
          </span>
        )}
      </span>
    </div>
  );
}

export default function SuppliersPage() {
  const auto = SUPPLIERS.filter((s) => s.autoPay).length;
  return (
    <>
      <AppTopbar
        greeting="Suppliers"
        action={
          <button className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
            <Plus className="h-3.5 w-3.5" /> Add supplier
          </button>
        }
      />
      <div className="p-5 md:p-8">
        <p className="mb-4 max-w-2xl text-[14px] leading-relaxed text-ink-muted">
          The payee allow-list. Payments can only go to these addresses — the
          vault rejects anything else, even from an owner or an agent. Adding or
          changing a recipient is a time-locked change.
        </p>
        <div className="overflow-hidden rounded-xl border border-hairline bg-white">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13px] text-ink-muted">
            <span>{SUPPLIERS.length} suppliers</span>
            <span className="font-mono text-[11px]">{auto} auto-pay enabled</span>
          </div>
          {SUPPLIERS.map((s) => (
            <Row key={s.name} s={s} />
          ))}
        </div>
      </div>
    </>
  );
}
