"use client";

import { useState } from "react";
import { ArrowUpRight, X, Loader2 } from "lucide-react";
import { usePortal } from "../../lib/portal";
import { TOKENS, type Token } from "../../lib/treasury-data";

/** "New payment" / "Swap" from the portal: same Orchestrator path as Slack; the vault's caps decide the route. */
export function NewRequestButton({ label = "New payment" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
        <ArrowUpRight className="h-3.5 w-3.5" /> {label}
      </button>
      {open && <NewRequestDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function NewRequestDialog({ onClose }: { onClose: () => void }) {
  const { suppliers, act, business } = usePortal();
  const [kind, setKind] = useState<"pay" | "swap">("pay");
  const [to, setTo] = useState(suppliers[0]?.name ?? "");
  const [token, setToken] = useState<Token>("OpenUSD");
  const [tokenOut, setTokenOut] = useState<Token>("USDC");
  const [amount, setAmount] = useState("");
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const canRequest = business?.roles.includes("REQUESTER");

  async function submit() {
    setBusy(true);
    setResult(undefined);
    try {
      const r =
        kind === "pay"
          ? await act<{ next: string }>("requestPayment", { to, token, amount, ref: ref || undefined, reason: reason || undefined, idempotencyKey: crypto.randomUUID() })
          : await act<{ next: string }>("swap", { tokenIn: token, tokenOut, amountIn: amount, reason: reason || undefined, idempotencyKey: crypto.randomUUID() });
      setResult({ ok: true, text: r.next });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const field = "w-full rounded-lg border border-hairline bg-white px-3 py-2 text-[13px] text-ink outline-none focus:border-indigo";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl border border-hairline bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex rounded-lg border border-hairline p-0.5">
            {(["pay", "swap"] as const).map((k) => (
              <button key={k} onClick={() => setKind(k)} className={`rounded-md px-3 py-1 font-mono text-[11px] uppercase ${kind === k ? "bg-ink text-paper" : "text-ink-muted"}`}>
                {k === "pay" ? "Payment" : "Swap"}
              </button>
            ))}
          </div>
          <button aria-label="Close" onClick={onClose} className="grid h-7 w-7 place-items-center rounded-md text-ink-subtle hover:bg-black/5">
            <X className="h-4 w-4" />
          </button>
        </div>
        {!canRequest && <p className="mt-3 rounded-lg bg-[#fdf1e3] px-3 py-2 text-[12px] text-[#b45309]">You don&apos;t hold the Requester role on this treasury, so the vault will refuse this. Ask from a requester&apos;s account.</p>}
        <div className="mt-4 space-y-3">
          {kind === "pay" ? (
            <>
              <label className="block text-[12px] text-ink-muted">
                Supplier
                <select value={to} onChange={(e) => setTo(e.target.value)} className={`${field} mt-1`}>
                  {suppliers.map((s) => (
                    <option key={s.address}>{s.name}</option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <input placeholder="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
                <select value={token} onChange={(e) => setToken(e.target.value as Token)} className={field}>
                  {TOKENS.map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
              <input placeholder="Invoice ref (optional)" value={ref} onChange={(e) => setRef(e.target.value)} className={field} />
            </>
          ) : (
            <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
              <input placeholder="Amount in" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
              <select value={token} onChange={(e) => setToken(e.target.value as Token)} className={field}>
                {TOKENS.map((t) => <option key={t}>{t}</option>)}
              </select>
              <select value={tokenOut} onChange={(e) => setTokenOut(e.target.value as Token)} className={field}>
                {TOKENS.filter((t) => t !== token).map((t) => <option key={t}>→ {t}</option>)}
              </select>
            </div>
          )}
          <input placeholder="Reason (shown to the approver)" value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
        </div>
        {result && <p className={`mt-3 text-[12.5px] ${result.ok ? "text-[#15803d]" : "text-[#b91c1c]"}`}>{result.text}</p>}
        <button
          disabled={busy || !amount || (kind === "pay" && !to)}
          onClick={submit}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-ink py-2.5 text-[13px] font-medium text-paper hover:opacity-90 disabled:opacity-40"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {kind === "pay" ? "Request payment" : "Request swap"}
        </button>
        <p className="mt-2 text-center font-mono text-[10.5px] text-ink-subtle">Checked against the vault before anything is signed.</p>
      </div>
    </div>
  );
}
