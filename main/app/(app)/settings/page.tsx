"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppTopbar } from "../../components/app/AppTopbar";
import { BUSINESS } from "../../lib/treasury-data";
import { useConfigured, setConfigured } from "../../lib/config-state";
import { SlidersHorizontal, ArrowRight, LogOut, Bell, Moon, Globe, RotateCcw } from "lucide-react";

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
  const router = useRouter();
  const configured = useConfigured();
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

        {/* profile */}
        <Card>
          <div className="border-b border-hairline px-5 py-4">
            <h2 className="text-[16px] font-semibold text-ink">Your profile</h2>
            <p className="mt-1 text-[13px] text-ink-muted">How you appear to your team. Your wallet is set by passkey login.</p>
          </div>
          <div className="flex items-center gap-4 px-5 py-4">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-indigo text-[20px] font-bold text-white">A</span>
            <div className="flex-1">
              <input
                defaultValue="Arjun"
                className="w-full max-w-xs rounded-lg border border-hairline bg-white px-3 py-1.5 text-[13px] text-ink outline-none focus:border-indigo"
              />
              <p className="mt-1.5 font-mono text-[11px] text-ink-subtle">Owner · {BUSINESS.gov}</p>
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
          <PrefRow icon={<Moon className="h-4 w-4" />} label="Dark mode" hint="Coming soon.">
            <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-ink-subtle">
              Soon
            </span>
          </PrefRow>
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
              <p className="mt-1 text-[13px] text-ink-muted">Signed in with passkey on this device.</p>
            </div>
            <button className="flex items-center gap-1.5 rounded-lg border border-hairline px-3.5 py-2 text-[13px] text-ink-muted hover:border-[#b91c1c]/40 hover:text-[#b91c1c]">
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </Card>

        {/* demo-only: return to the unconfigured first-run state */}
        <Card className="border-dashed p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
                <RotateCcw className="h-4 w-4 text-ink-subtle" /> Reset demo
              </h2>
              <p className="mt-1 text-[13px] text-ink-muted">
                {configured
                  ? "Clear the configured state and return the business to first-run onboarding."
                  : "Business is currently unconfigured — open Configurations to run the setup wizard."}
              </p>
            </div>
            <button
              onClick={() => {
                setConfigured(false);
                router.push("/configure");
              }}
              disabled={!configured}
              className="shrink-0 rounded-lg border border-hairline px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              Reset to onboarding
            </button>
          </div>
        </Card>
      </div>
    </>
  );
}
