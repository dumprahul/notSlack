"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { useState } from "react";
import { usePortal, short, type TeamMember } from "../../lib/portal";
import { NotLive } from "../../components/app/NotLive";
import { AddToTeam, KeyReveal } from "../../components/app/TeamDialogs";
import { Bot, ShieldAlert, Plus, Power, Activity, RefreshCw, Loader2 } from "lucide-react";

const META = {
  worker: {
    blurb: "Reads invoices and requests payments, makes small auto-payments, and rebalances tokens — always inside the vault caps.",
    icon: <Bot className="h-5 w-5" />,
  },
  watchdog: {
    blurb: "Watches every request, flags changed supplier addresses, and can veto a time-locked request or pause the vault.",
    icon: <ShieldAlert className="h-5 w-5" />,
  },
};

function AgentCard({ a }: { a: TeamMember }) {
  const { isOwner, act, overview } = usePortal();
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const [keys, setKeys] = useState<{ name: string; apiKey: string }[]>([]);
  const worker = a.roles.includes("AI_AGENT");
  const meta = worker ? META.worker : META.watchdog;
  const active = a.status === "active";
  const usdc = overview?.tokens.find((t) => t.token === "USDC");
  const caps = worker
    ? usdc
      ? `USDC agentCap ${usdc.caps.agentPay} / day ${usdc.dailyLimit.agentPay} · autoCap ${usdc.caps.autoPay} / day ${usdc.dailyLimit.autoPay}`
      : "AI_AGENT"
    : "VETOER · GUARDIAN · no spend permission";
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <section className="flex flex-col rounded-xl border border-hairline bg-white p-5">
      <div className="flex items-start justify-between">
        <span className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-lg bg-indigo/10 text-indigo">{meta.icon}</span>
          <span className="flex flex-col leading-tight">
            <span className="text-[15px] font-semibold text-ink">{a.name}</span>
            <span className="font-mono text-[11px] text-ink-subtle">{short(a.address)} · {a.wallet} wallet</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium" style={active ? { background: "#e7f6ec", color: "#15803d" } : { background: "#efefec", color: "#86857f" }}>
          <Activity className="h-3 w-3" /> {active ? "Active" : "Revoked"}
        </span>
      </div>
      <p className="mt-4 text-[13.5px] leading-relaxed text-ink-muted">{meta.blurb}</p>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {a.roles.map((r) => (
          <span key={r} className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-ink-muted">{r}</span>
        ))}
      </div>
      <p className="mt-3 font-mono text-[11px] text-ink-subtle">{caps}</p>
      <KeyReveal keys={keys} />
      {msg && <p className="mt-2 text-[12px] text-ink-muted">{msg}</p>}
      {isOwner && active && (
        <div className="mt-5 flex items-center justify-between border-t border-hairline pt-4">
          <button
            disabled={!!busy}
            onClick={() => run("k", async () => setKeys([await act<{ name: string; apiKey: string }>("rotateAgentKey", { id: a.id })]))}
            className="flex items-center gap-1 font-mono text-[11px] text-indigo hover:underline disabled:opacity-50"
          >
            {busy === "k" ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} New API key
          </button>
          <button
            disabled={!!busy}
            onClick={() =>
              confirm(`Turn off ${a.name}? Its API key stops working at once.`) &&
              run("x", async () => setMsg((await act<{ next: string }>("revoke", { kind: "agent", id: a.id })).next))
            }
            className="flex items-center gap-1.5 rounded-md border border-[#b91c1c]/40 px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wide text-[#b91c1c] hover:bg-[#fdeaea] disabled:opacity-50"
          >
            {busy === "x" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Power className="h-3 w-3" />} Kill switch
          </button>
        </div>
      )}
    </section>
  );
}

export default function AgentsPage() {
  const { live, team, isOwner } = usePortal();
  const [adding, setAdding] = useState(false);
  const agents = team.filter((t) => t.kind === "agent");
  if (!live)
    return (
      <>
        <AppTopbar greeting="Agents" />
        <NotLive />
      </>
    );
  return (
    <>
      <AppTopbar
        greeting="Agents"
        action={
          isOwner ? (
            <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
              <Plus className="h-3.5 w-3.5" /> Add agent
            </button>
          ) : undefined
        }
      />
      <div className="p-5 md:p-8">
        <p className="mb-5 max-w-2xl text-[14px] leading-relaxed text-ink-muted">
          AI operators act through the vault but never hold keys: each signs with its own Privy server wallet. The kill
          switch deletes its API key at once.
        </p>
        <div className="grid gap-5 md:grid-cols-2">
          {agents.map((a) => (
            <AgentCard key={a.id} a={a} />
          ))}
          {agents.length === 0 && <p className="text-[13px] text-ink-muted">No agents on this treasury.</p>}
        </div>
        {adding && <AddToTeam kind="agent" onClose={() => setAdding(false)} />}
      </div>
    </>
  );
}
