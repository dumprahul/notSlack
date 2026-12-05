"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { MEMBERS } from "../../lib/treasury-data";
import { Bot, ShieldAlert, Plus, Power, Activity } from "lucide-react";

const AGENTS = MEMBERS.filter((m) => m.roles.includes("AGENT") || m.name.includes("Agent"));

const AGENT_META: Record<string, { blurb: string; caps: string; icon: React.ReactNode }> = {
  "Invoice Bot": {
    blurb: "Reads invoices and requests payments, makes small auto-payments, and rebalances tokens — always inside the vault caps.",
    caps: "agentCap 200 / day 1,000 · autoCap 100 / day 300",
    icon: <Bot className="h-5 w-5" />,
  },
  "Risk Agent": {
    blurb: "Watches every request, flags changed supplier addresses, and can veto a time-locked request or pause the vault.",
    caps: "VETOER · GUARDIAN · no spend permission",
    icon: <ShieldAlert className="h-5 w-5" />,
  },
};

export default function AgentsPage() {
  return (
    <>
      <AppTopbar
        greeting="Agents"
        action={
          <button className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
            <Plus className="h-3.5 w-3.5" /> Add agent
          </button>
        }
      />
      <div className="p-5 md:p-8">
        <p className="mb-5 max-w-2xl text-[14px] leading-relaxed text-ink-muted">
          AI operators act through the vault but never hold keys. Disabling an
          agent revokes its API key instantly and its on-chain wallet via{" "}
          <span className="font-mono text-[12px]">REVOKE_WALLET</span>.
        </p>

        <div className="grid gap-5 md:grid-cols-2">
          {AGENTS.map((a) => {
            const meta = AGENT_META[a.name] ?? AGENT_META["Invoice Bot"];
            return (
              <section key={a.name} className="flex flex-col rounded-xl border border-hairline bg-white p-5">
                <div className="flex items-start justify-between">
                  <span className="flex items-center gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-lg bg-indigo/10 text-indigo">
                      {meta.icon}
                    </span>
                    <span className="flex flex-col leading-tight">
                      <span className="text-[15px] font-semibold text-ink">{a.name}</span>
                      <span className="font-mono text-[11px] text-ink-subtle">{a.address}</span>
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ background: "#e7f6ec", color: "#15803d" }}>
                    <Activity className="h-3 w-3" /> Active
                  </span>
                </div>

                <p className="mt-4 text-[13.5px] leading-relaxed text-ink-muted">{meta.blurb}</p>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  {a.roles.map((r) => (
                    <span key={r} className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-ink-muted">
                      {r}
                    </span>
                  ))}
                </div>

                <p className="mt-3 font-mono text-[11px] text-ink-subtle">{meta.caps}</p>

                <div className="mt-5 flex items-center justify-between border-t border-hairline pt-4">
                  <span className="font-mono text-[11px] text-ink-subtle">API key · ••••••3f1e</span>
                  <button className="flex items-center gap-1.5 rounded-md border border-[#b91c1c]/40 px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wide text-[#b91c1c] hover:bg-[#fdeaea]">
                    <Power className="h-3 w-3" /> Kill switch
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
