"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { useState } from "react";
import { type Supplier } from "../../lib/treasury-data";
import { usePortal } from "../../lib/portal";
import { NotLive } from "../../components/app/NotLive";
import { Plus, Building2, Check, X, Loader2 } from "lucide-react";

/** Owner: allow-list a new payee. It's a time-locked vault change: vetoable, then the owner releases it. */
function AddSupplier({ onClose }: { onClose: () => void }) {
  const { act, overview } = usePortal();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const valid = name.trim() && /^0x[0-9a-fA-F]{40}$/.test(address);
  const field = "w-full rounded-lg border border-hairline bg-white px-3 py-2 text-[13px] text-ink outline-none focus:border-indigo";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl border border-hairline bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-[17px] font-semibold text-ink">Add supplier</h2>
        <p className="mt-1 text-[13px] text-ink-muted">
          Signed by your wallet. It waits the {overview?.timeLock.text ?? "time lock"} veto window, then you release it from Requests.
        </p>
        <div className="mt-4 space-y-3">
          <input placeholder="Name (what staff and agents call it)" value={name} onChange={(e) => setName(e.target.value)} className={field} />
          <input placeholder="0x… payout address" value={address} onChange={(e) => setAddress(e.target.value.trim())} className={`${field} font-mono`} />
        </div>
        {msg && <p className={`mt-3 text-[12.5px] ${msg.ok ? "text-[#15803d]" : "text-[#b91c1c]"}`}>{msg.text}</p>}
        <div className="mt-5 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-xl border border-hairline py-2.5 text-[13px] text-ink-muted">Close</button>
          <button
            disabled={!valid || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await act<{ next: string }>("ownerChange", { change: { op: "setRecipient", address, ok: true, name: name.trim(), reason: `Add supplier ${name.trim()}` } });
                setMsg({ ok: true, text: r.next });
              } catch (e) {
                setMsg({ ok: false, text: (e as Error).message });
              } finally {
                setBusy(false);
              }
            }}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-ink py-2.5 text-[13px] font-medium text-paper disabled:opacity-40"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign & request
          </button>
        </div>
      </div>
    </div>
  );
}

function usd(n?: number, token?: string) {
  return n == null ? "—" : `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${token ?? ""}`.trim();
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
              <span>{usd(s.monthLeft, s.token)} left</span>
              <span className="tabular">{usd(s.monthlyCap, s.token)}/mo</span>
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
  const { live, suppliers: SUPPLIERS, isOwner } = usePortal();
  const [adding, setAdding] = useState(false);
  const auto = SUPPLIERS.filter((s) => s.autoPay).length;
  if (!live)
    return (
      <>
        <AppTopbar greeting="Suppliers" />
        <NotLive />
      </>
    );
  return (
    <>
      <AppTopbar
        greeting="Suppliers"
        action={
          isOwner ? (
            <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
              <Plus className="h-3.5 w-3.5" /> Add supplier
            </button>
          ) : undefined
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
            <Row key={s.address} s={s} />
          ))}
          {SUPPLIERS.length === 0 && <p className="px-4 py-10 text-center text-[13px] text-ink-muted">No suppliers yet.</p>}
        </div>
        {adding && <AddSupplier onClose={() => setAdding(false)} />}
      </div>
    </>
  );
}
