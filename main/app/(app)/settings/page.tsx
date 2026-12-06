"use client";

import { useState } from "react";
import Link from "next/link";
import { usePrivy } from "@privy-io/react-auth";
import { AppTopbar } from "../../components/app/AppTopbar";
import { usePortal, short } from "../../lib/portal";
import { SlidersHorizontal, ArrowRight, LogOut, Bell, Globe, PauseCircle, PlayCircle, Hourglass, Loader2 } from "lucide-react";

/** Pause (any guardian, instant) / unpause (owner, behind the time lock) and the time lock itself (owner, instant). */
function TreasuryControls() {
  const { live, overview, business, isOwner, act } = usePortal();
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [days, setDays] = useState<string>("");
  if (!live || !overview) return null;
  const guardian = business?.roles.includes("GUARDIAN");
  const run = async (what: string, action: string, body: Record<string, unknown>) => {
    setBusy(what);
    setMsg(undefined);
    try {
      const r = await act<{ next?: string }>(action, body);
      setMsg({ ok: true, text: r.next ?? "done" });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };
  const current = Number(overview.timeLock.seconds) / 86_400;
  return (
    <Card>
      <div className="border-b border-hairline px-5 py-4">
        <h2 className="text-[16px] font-semibold text-ink">Treasury controls</h2>
        <p className="mt-1 text-[13px] text-ink-muted">Enforced by the vault. Owner actions are signed by your Privy wallet.</p>
      </div>
      <PrefRow
        icon={overview.paused ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
        label={overview.paused ? "Vault is paused" : "Emergency pause"}
        hint={overview.paused ? "Unpausing is an owner change that waits the veto window." : "Any guardian freezes every payment and swap at once."}
      >
        {overview.paused ? (
          <button disabled={!isOwner || !!busy} onClick={() => run("u", "ownerChange", { change: { op: "unpause", reason: "Unpause from the portal" } })} className="flex items-center gap-1.5 rounded-lg border border-hairline px-3 py-1.5 text-[13px] text-ink hover:border-ink disabled:opacity-40">
            {busy === "u" && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Request unpause
          </button>
        ) : (
          <button disabled={!guardian || !!busy} title={guardian ? "" : "Needs the Guardian role"} onClick={() => confirm("Pause all payments and swaps now?") && run("p", "pause", { reason: "Paused from the portal" })} className="flex items-center gap-1.5 rounded-lg border border-[#b91c1c]/40 px-3 py-1.5 text-[13px] text-[#b91c1c] hover:bg-[#fdeaea] disabled:opacity-40">
            {busy === "p" && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Pause vault
          </button>
        )}
      </PrefRow>
      <PrefRow icon={<Hourglass className="h-4 w-4" />} label={`Time lock · ${overview.timeLock.text}`} hint="One veto window for large payments and rule changes. Applies to new requests; shortening alerts everyone.">
        {isOwner ? (
          <span className="flex items-center gap-2">
            <input inputMode="numeric" placeholder={String(current)} value={days} onChange={(e) => setDays(e.target.value.replace(/[^\d]/g, ""))} className="w-14 rounded-lg border border-hairline px-2 py-1.5 text-right text-[13px] outline-none focus:border-indigo" />
            <span className="text-[12px] text-ink-muted">days</span>
            <button disabled={!days || !!busy} onClick={() => run("t", "ownerTimeLock", { seconds: Number(days) * 86_400, reason: "Changed in the portal" })} className="flex items-center gap-1.5 rounded-lg border border-hairline px-3 py-1.5 text-[13px] text-ink hover:border-ink disabled:opacity-40">
              {busy === "t" && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Sign
            </button>
          </span>
        ) : (
          <span className="text-[12px] text-ink-subtle">Owner only</span>
        )}
      </PrefRow>
      {msg && <p className={`px-5 pb-4 text-[12.5px] ${msg.ok ? "text-[#15803d]" : "text-[#b91c1c]"}`}>{msg.text}</p>}
    </Card>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-hairline bg-white ${className}`}>{children}</section>;
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? "bg-[#15803d]" : "bg-hairline-strong"}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${on ? "translate-x-4" : "translate-x-0"}`} />
    </button>
  );
}

function PrefRow({ icon, label, hint, children }: { icon: React.ReactNode; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-hairline/70 px-5 py-4 last:border-0">
      <span className="flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#f7f6f4] text-ink-muted">{icon}</span>
        <span className="flex flex-col leading-tight">
          <span className="text-[13.5px] font-medium text-ink">{label}</span>
          {hint && <span className="text-[12px] text-ink-muted">{hint}</span>}
        </span>
      </span>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const { logout } = usePrivy();
  const { user, business, isOwner } = usePortal();
  const [notify, setNotify] = useState({ approvals: true, veto: true, agentFyi: false, digest: true });

  return (
    <>
      <AppTopbar greeting="Settings" />
      <div className="mx-auto max-w-3xl space-y-5 p-5 md:p-8">
        {/* pointer to Configurations — the heavy lifting moved there */}
        <Link
          href="/configure"
          className="group flex items-center justify-between rounded-xl border border-hairline bg-white px-5 py-4 transition-colors hover:border-indigo"
        >
          <span className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-indigo/10 text-indigo">
              <SlidersHorizontal className="h-4.5 w-4.5" />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="text-[14px] font-medium text-ink">Business configuration</span>
              <span className="text-[12.5px] text-ink-muted">Token limits, suppliers, swaps, roles, agents, time lock — enforced on-chain.</span>
            </span>
          </span>
          <ArrowRight className="h-4 w-4 text-ink-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-indigo" />
        </Link>

        <TreasuryControls />

        {/* profile */}
        <Card>
          <div className="border-b border-hairline px-5 py-4">
            <h2 className="text-[16px] font-semibold text-ink">Your profile</h2>
            <p className="mt-1 text-[13px] text-ink-muted">Your sign-in and the wallet Privy created for you.</p>
          </div>
          <div className="flex items-center gap-4 px-5 py-4">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-indigo text-[20px] font-bold text-white">{(user?.email?.[0] ?? "?").toUpperCase()}</span>
            <div className="flex-1">
              <p className="text-[14px] font-medium text-ink">{user?.email ?? "No email linked"}</p>
              <p className="mt-1.5 font-mono text-[11px] text-ink-subtle">
                {isOwner ? "Owner" : (business?.roles.join(" · ") ?? "Member")} · wallet {short(user?.wallet) || "being created"}
              </p>
            </div>
          </div>
        </Card>

        {/* notifications */}
        <Card>
          <div className="border-b border-hairline px-5 py-4">
            <h2 className="text-[16px] font-semibold text-ink">Notifications</h2>
            <p className="mt-1 text-[13px] text-ink-muted">What notSlack pings you about. These are personal — they don&apos;t change on-chain rules.</p>
          </div>
          <PrefRow icon={<Bell className="h-4 w-4" />} label="Approval requests" hint="When a payment needs your click.">
            <Toggle on={notify.approvals} onChange={(v) => setNotify((n) => ({ ...n, approvals: v }))} label="Approval requests" />
          </PrefRow>
          <PrefRow icon={<Bell className="h-4 w-4" />} label="Veto countdowns" hint="Big payments and rule changes in their window.">
            <Toggle on={notify.veto} onChange={(v) => setNotify((n) => ({ ...n, veto: v }))} label="Veto countdowns" />
          </PrefRow>
          <PrefRow icon={<Bell className="h-4 w-4" />} label="Agent FYIs" hint="Auto-payments and swaps agents made inside caps.">
            <Toggle on={notify.agentFyi} onChange={(v) => setNotify((n) => ({ ...n, agentFyi: v }))} label="Agent FYIs" />
          </PrefRow>
          <PrefRow icon={<Bell className="h-4 w-4" />} label="Daily digest" hint="A morning summary of treasury activity.">
            <Toggle on={notify.digest} onChange={(v) => setNotify((n) => ({ ...n, digest: v }))} label="Daily digest" />
          </PrefRow>
        </Card>

        {/* preferences */}
        <Card>
          <div className="border-b border-hairline px-5 py-4">
            <h2 className="text-[16px] font-semibold text-ink">Preferences</h2>
          </div>
          <PrefRow icon={<Globe className="h-4 w-4" />} label="Display currency" hint="Values shown across the app.">
            <select className="rounded-lg border border-hairline bg-white px-3 py-1.5 text-[13px] text-ink outline-none focus:border-indigo">
              <option>USD</option>
              <option>EUR</option>
              <option>INR</option>
            </select>
          </PrefRow>
        </Card>

        {/* session */}
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Session</h2>
              <p className="mt-1 text-[13px] text-ink-muted">Signed in with Privy on this device.</p>
            </div>
            <button onClick={() => void logout()} className="flex items-center gap-1.5 rounded-lg border border-hairline px-3.5 py-2 text-[13px] text-ink-muted hover:border-[#b91c1c]/40 hover:text-[#b91c1c]">
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </Card>

      </div>
    </>
  );
}
