"use client";

import { useState } from "react";
import { Loader2, Copy, Check } from "lucide-react";
import { usePortal } from "../../lib/portal";
import { useOnboarding } from "../../lib/onboarding";

const STAFF_ROLES = [
  ["REQUESTER", "Requester"],
  ["FAST_APPROVER", "Approver"],
  ["VETOER", "Vetoer"],
  ["GUARDIAN", "Guardian"],
] as const;

export function KeyReveal({ keys }: { keys: { name: string; apiKey: string }[] }) {
  const [copied, setCopied] = useState<string>();
  if (!keys.length) return null;
  return (
    <div className="mt-3 rounded-lg border border-[#b45309]/30 bg-[#fdf1e3] p-3">
      <p className="text-[12px] font-medium text-[#b45309]">Agent API keys: copy them now, they are shown once.</p>
      {keys.map((k) => (
        <div key={k.name} className="mt-2 flex items-center gap-2">
          <span className="w-24 shrink-0 truncate text-[12px] text-ink">{k.name}</span>
          <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1 font-mono text-[11px] text-ink">{k.apiKey}</code>
          <button
            aria-label={`Copy ${k.name} key`}
            onClick={() => {
              void navigator.clipboard.writeText(k.apiKey);
              setCopied(k.name);
            }}
            className="grid h-7 w-7 place-items-center rounded-md border border-hairline bg-white"
          >
            {copied === k.name ? <Check className="h-3.5 w-3.5 text-[#15803d]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
      ))}
    </div>
  );
}

/** Add a member or an agent after launch: the role grants are signed by the owner's wallet and sent on-chain. */
export function AddToTeam({ kind, onClose }: { kind: "member" | "agent"; onClose: () => void }) {
  const { team, act, business } = usePortal();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>(["REQUESTER"]);
  const [type, setType] = useState<"worker" | "watchdog">("worker");
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [err, setErr] = useState<string>();
  const { status, keys } = useOnboarding(business?.id, started);

  const active = team.filter((t) => t.status === "active");
  const members = active.filter((t) => t.kind === "member" && t.email).map((t) => ({ name: t.name, email: t.email!, roles: t.roles }));
  const agents = active
    .filter((t) => t.kind === "agent")
    .map((t) => ({ name: t.name, type: t.roles.includes("AI_AGENT") ? ("worker" as const) : ("watchdog" as const) }));
  const valid = kind === "member" ? name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && roles.length > 0 : name.trim();

  async function submit() {
    setBusy(true);
    setErr(undefined);
    try {
      await act("updateTeam", {
        members: kind === "member" ? [...members, { name: name.trim(), email: email.trim().toLowerCase(), roles }] : members,
        agents: kind === "agent" ? [...agents, { name: name.trim(), type }] : agents,
      });
      setStarted(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = "w-full rounded-lg border border-hairline bg-white px-3 py-2 text-[13px] text-ink outline-none focus:border-indigo";
  const running = started && (!status || status.status === "running");
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onClick={running ? undefined : onClose}>
      <div className="w-full max-w-md rounded-2xl border border-hairline bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-[17px] font-semibold text-ink">{kind === "member" ? "Invite a member" : "Add an agent"}</h2>
        <p className="mt-1 text-[13px] text-ink-muted">
          {kind === "member"
            ? "They sign in with this email. A Privy wallet is created for them and its roles are granted on-chain, signed by your wallet."
            : "The agent gets its own Privy wallet and an API key for the MCP server. Its role is granted on-chain, signed by your wallet."}
        </p>
        {!started && (
          <div className="mt-4 space-y-3">
            <input placeholder={kind === "member" ? "Name" : "Agent name"} value={name} onChange={(e) => setName(e.target.value)} className={field} />
            {kind === "member" ? (
              <>
                <input placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
                <div className="flex flex-wrap gap-1.5">
                  {STAFF_ROLES.map(([code, label]) => {
                    const on = roles.includes(code);
                    return (
                      <button
                        key={code}
                        onClick={() => setRoles((r) => (on ? r.filter((x) => x !== code) : [...r, code]))}
                        className={`rounded-full border px-3 py-1 text-[12px] ${on ? "border-indigo bg-indigo/10 text-indigo" : "border-hairline text-ink-muted"}`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <select value={type} onChange={(e) => setType(e.target.value as "worker" | "watchdog")} className={field}>
                <option value="worker">Worker: requests, tiny auto-pay and swaps</option>
                <option value="watchdog">Risk watchdog: veto and pause, no spending</option>
              </select>
            )}
          </div>
        )}
        {started && (
          <div className="mt-4 rounded-lg border border-hairline bg-[#faf9f8] p-3">
            <p className="flex items-center gap-2 text-[13px] text-ink">
              {running ? <Loader2 className="h-4 w-4 animate-spin text-indigo" /> : <Check className="h-4 w-4 text-[#15803d]" />}
              {running ? "Granting roles on-chain…" : status?.status === "failed" ? "Stopped" : "Done: roles granted and read back"}
            </p>
            <p className="mt-1 font-mono text-[11px] text-ink-subtle">{status?.log?.at(-1)?.line}</p>
            {status?.status === "failed" && <p className="mt-1 text-[12px] text-[#b91c1c]">{status.error}</p>}
          </div>
        )}
        <KeyReveal keys={keys} />
        {err && <p className="mt-3 text-[12.5px] text-[#b91c1c]">{err}</p>}
        <div className="mt-5 flex gap-2">
          <button disabled={running} onClick={onClose} className="flex-1 rounded-xl border border-hairline py-2.5 text-[13px] text-ink-muted disabled:opacity-40">
            {started && !running ? "Close" : "Cancel"}
          </button>
          {!started && (
            <button disabled={!valid || busy} onClick={submit} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-ink py-2.5 text-[13px] font-medium text-paper disabled:opacity-40">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign & add
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
