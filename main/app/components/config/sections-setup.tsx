"use client";

import { useState } from "react";
import {
  ROLE_CATALOG,
  type RoleCode,
  type AgentConfig,
  type BusinessConfig,
  TOKENS,
  PLATFORM_VALUES,
} from "../../lib/treasury-data";
import { usePortal } from "../../lib/portal";
import { useOnboarding, type OnboardStatus } from "../../lib/onboarding";
import { toPortalConfig } from "../../lib/wizard";
import { KeyReveal } from "../app/TeamDialogs";
import { Loader2, Plus, Trash2, XCircle } from "lucide-react";
import { SectionCard, FieldRow, TextField, Toggle, SoftWarning, BoolPill, ReadValue } from "./primitives";
import type { SectionProps } from "./sections-core";
import {
  MessageSquare,
  AlertTriangle,
  Check,
  KeyRound,
  Bot,
  ShieldAlert,
  CheckCircle2,
  Circle,
  QrCode,
  Copy,
} from "lucide-react";

/* ------------------------------- §7 Slack --------------------------------- */

/** Owner: generate a one-time code, then type `/notslack connect <code>` in the Slack workspace. */
function SlackConnect() {
  const { live, business, api, refresh } = usePortal();
  const [code, setCode] = useState<{ code: string; expiresAt: string }>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [copied, setCopied] = useState(false);
  if (!live || !business?.live)
    return <span className="text-[13px] text-ink-muted">Available once your treasury is set up. Then you connect Slack from here.</span>;
  const cmd = code ? `/notslack connect ${code.code}` : "";
  const make = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      setCode(await api<{ code: string; expiresAt: string }>("slackConnectCode", { businessId: business.id }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!confirm("Disconnect this Slack workspace? Everyone will need to link again.")) return;
    setBusy(true);
    try {
      await api("slackDisconnect", { businessId: business.id });
      setCode(undefined);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {business.slackConnected && <span className="inline-flex items-center gap-1 rounded bg-[#e8f5ec] px-2 py-1 text-[12px] font-medium text-[#15803d]"><Check className="h-3.5 w-3.5" /> Slack connected</span>}
        <button onClick={make} disabled={busy} className="flex items-center gap-2 rounded-lg bg-[#4A154B] px-3.5 py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
          {business.slackConnected ? "Reconnect with a new code" : "Connect Slack"}
        </button>
        {business.slackConnected && (
          <button onClick={disconnect} disabled={busy} className="rounded-lg border border-hairline bg-white px-3 py-2 text-[13px] text-ink-muted hover:text-ink">Disconnect</button>
        )}
      </div>
      {code && (
        <div className="rounded-lg border border-hairline bg-[#f7f6f4] p-3 text-[13px] text-ink-muted">
          <p>In your Slack workspace (with the notSlack app installed), type this as the owner. The code works once and expires at {new Date(code.expiresAt).toLocaleTimeString()}:</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="rounded bg-white px-2 py-1 font-mono text-[13px] text-ink">{cmd}</code>
            <button
              onClick={() => { void navigator.clipboard?.writeText(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
              className="inline-flex items-center gap-1 text-[12px] text-indigo hover:underline"
            >
              <Copy className="h-3.5 w-3.5" /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-2 text-[12px]">notSlack then creates the channels (approvals, treasury, transactions, suppliers, team, agents, settings, activity, alerts), links your team by email and invites them by role.</p>
        </div>
      )}
      {err && <p className="text-[12.5px] text-[#b91c1c]">{err}</p>}
    </div>
  );
}

export function SlackSection({ config, setConfig, mode, readOnly, card }: SectionProps) {
  const ro = !!readOnly;
  return (
    <SectionCard title="Slack" desc="Where approval cards, veto countdowns and agent activity appear. Your team is linked by the email they sign in with here, and added to the right channels for their role." {...card}>
      <FieldRow label="Connect Slack">
        <SlackConnect />
      </FieldRow>
      <FieldRow label="Approvals channel" hint="Created for you as #ns-approvals when you connect." badge={mode === "settings" ? "instant" : undefined}>
        {ro ? <ReadValue mono>{config.slackChannel}</ReadValue> : <TextField value={config.slackChannel} mono onChange={(v) => setConfig((c) => ({ ...c, slackChannel: v }))} />}
      </FieldRow>
      <FieldRow label="Bot name" badge={mode === "settings" ? "locked" : undefined}>
        <span className="rounded-lg border border-hairline bg-[#f7f6f4] px-3 py-1.5 font-mono text-[12px] text-ink-muted">nS Treasury</span>
      </FieldRow>
    </SectionCard>
  );
}

/* --------------------------- §8 Team and roles ---------------------------- */
const STAFF: RoleCode[] = ["REQUESTER", "FAST_APPROVER", "VETOER", "GUARDIAN"];

export function TeamSection({ config, setConfig, mode, readOnly, card }: SectionProps) {
  const ro = !!readOnly || mode === "settings";
  const people = config.roles.filter((m) => !m.roles.includes("OWNER") && m.kind !== "agent");
  const count = (code: RoleCode) =>
    code === "OWNER" ? 1 : people.filter((m) => m.roles.includes(code)).length + (code === "VETOER" || code === "GUARDIAN" ? config.agents.filter((a) => a.type === "watchdog").length : 0);
  const missing = ROLE_CATALOG.filter((r) => (r.code === "REQUESTER" || r.code === "FAST_APPROVER" || r.code === "GUARDIAN") && count(r.code) === 0);
  const update = (i: number, patch: Partial<(typeof people)[number]>) =>
    setConfig((c) => {
      const list = c.roles.filter((m) => !m.roles.includes("OWNER") && m.kind !== "agent");
      list[i] = { ...list[i], ...patch };
      return { ...c, roles: list };
    });
  const toggle = (i: number, code: RoleCode) => update(i, { roles: people[i].roles.includes(code) ? people[i].roles.filter((r) => r !== code) : [...people[i].roles, code] });
  const field = "rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-indigo";
  return (
    <SectionCard
      title="Team and roles"
      desc="Add people by email and tick roles. Each gets a Privy wallet, and signs in here with that email to approve, veto or pause."
      {...card}
    >
      <div className="divide-y divide-hairline/70">
        {people.map((m, i) => (
          <div key={i} className="flex flex-col gap-2 px-5 py-3.5">
            {ro ? (
              <span className="flex flex-col leading-tight">
                <span className="text-[13.5px] font-medium text-ink">{m.name}</span>
                <span className="font-mono text-[11px] text-ink-subtle">{m.email ?? m.address}</span>
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-2">
                <input placeholder="Name" value={m.name} onChange={(e) => update(i, { name: e.target.value })} className={`${field} w-36`} />
                <input placeholder="email@company.com" type="email" value={m.email ?? ""} onChange={(e) => update(i, { email: e.target.value.trim() })} className={`${field} w-64`} />
                <button aria-label={`Remove ${m.name}`} onClick={() => setConfig((c) => ({ ...c, roles: people.filter((_, j) => j !== i) }))} className="grid h-7 w-7 place-items-center rounded-md text-ink-subtle hover:bg-black/5 hover:text-[#b91c1c]">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
            <span className="flex flex-wrap gap-1.5">
              {STAFF.map((code) => {
                const on = m.roles.includes(code);
                const label = ROLE_CATALOG.find((r) => r.code === code)!.label;
                return ro ? (
                  on && <span key={code} className="rounded-md bg-indigo/8 px-2 py-1 text-[11px] font-medium text-indigo">{label}</span>
                ) : (
                  <button key={code} onClick={() => toggle(i, code)} className={`rounded-full border px-2.5 py-1 text-[12px] ${on ? "border-indigo bg-indigo/10 text-indigo" : "border-hairline text-ink-muted hover:border-hairline-strong"}`}>
                    {label}
                  </button>
                );
              })}
            </span>
          </div>
        ))}
        {people.length === 0 && <p className="px-5 py-4 text-[13px] text-ink-muted">No team members yet.</p>}
      </div>
      {!ro && (
        <button
          onClick={() => setConfig((c) => ({ ...c, roles: [...people, { name: "", email: "", address: "", roles: ["REQUESTER"], status: "active" }] }))}
          className="flex w-full items-center gap-1.5 border-t border-hairline px-5 py-3 text-[13px] text-indigo hover:bg-black/[0.02]"
        >
          <Plus className="h-3.5 w-3.5" /> Add person
        </button>
      )}
      <div className="grid gap-px border-t border-hairline bg-hairline sm:grid-cols-5">
        {ROLE_CATALOG.map((r) => (
          <div key={r.code} className="bg-white px-3 py-2">
            <p className="text-[12px] font-medium text-ink">{r.label}</p>
            <p className="font-mono text-[10px] text-ink-subtle">{count(r.code)} / {r.max}</p>
          </div>
        ))}
      </div>
      {missing.length > 0 && (
        <div className="px-5 py-3">
          <SoftWarning>
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            No {missing.map((m) => m.label.toLowerCase()).join(", ")} yet. The vault needs at least one of each to operate.
          </SoftWarning>
        </div>
      )}
      {mode === "settings" && (
        <p className="border-t border-hairline px-5 py-3 text-[12px] text-ink-muted">
          Add or remove people on the Members and Agents pages: new roles are granted on-chain with your signature.
        </p>
      )}
    </SectionCard>
  );
}

/* ------------------------------ §9 Agents --------------------------------- */

const MCP_TOOLS = [
  { tool: "get_balances · get_policy · list_suppliers · list_pending", who: "All agents", what: "Read" },
  { tool: "request_payment", who: "Worker", what: "agentPay · human approves" },
  { tool: "auto_pay", who: "Worker", what: "agentAutoPay · no human, tiny" },
  { tool: "swap", who: "Worker", what: "agentSwap · no human, tiny" },
  { tool: "veto · pause", who: "Risk watchdog", what: "Stop a request / freeze vault" },
];

export function AgentsSection({ config, setConfig, readOnly, card }: SectionProps) {
  const ro = !!readOnly;
  const setAgent = (i: number, patch: Partial<AgentConfig>) =>
    setConfig((c) => {
      const next = [...c.agents];
      next[i] = { ...next[i], ...patch };
      return { ...c, agents: next };
    });

  return (
    <SectionCard title="AI agents" desc="Agents request payments and do tiny auto-payments and swaps inside caps. Each signs with its own Privy server wallet; you get an API key for the MCP server once the treasury is live." {...card}>
      <div className="divide-y divide-hairline/70">
        {config.agents.map((a, i) => {
          const watchdog = a.type === "watchdog";
          const caps = [["canRequest", "Can request payments"], ["canAutoPay", "Can auto-pay"], ["canSwap", "Can swap"]] as const;
          return (
            <div key={i} className="px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className={`grid h-8 w-8 place-items-center rounded-lg ${watchdog ? "bg-[#b91c1c]/10 text-[#b91c1c]" : "bg-indigo/10 text-indigo"}`}>
                  {watchdog ? <ShieldAlert className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                </span>
                <span className="flex flex-col leading-tight">
                  {ro ? (
                    <span className="text-[14px] font-medium text-ink">{a.name}</span>
                  ) : (
                    <input value={a.name} onChange={(e) => setAgent(i, { name: e.target.value })} className="w-48 rounded-md border border-hairline px-2 py-1 text-[13.5px] font-medium text-ink outline-none focus:border-indigo" />
                  )}
                  <span className="font-mono text-[10px] uppercase text-ink-subtle">
                    {watchdog ? "Risk watchdog · VETOER + GUARDIAN" : "Worker · AI_AGENT"} · {a.hosted ? "Hosted by notSlack" : "Own (MCP)"}
                  </span>
                </span>
                {!ro && (
                  <button aria-label={`Remove ${a.name}`} onClick={() => setConfig((c) => ({ ...c, agents: c.agents.filter((_, j) => j !== i) }))} className="ml-auto grid h-7 w-7 place-items-center rounded-md text-ink-subtle hover:bg-black/5 hover:text-[#b91c1c]">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {!watchdog && (
                <div className="mt-3 flex flex-wrap gap-2 pl-11">
                  {caps.map(([k, label]) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-2 rounded-full border border-hairline bg-white py-1 pl-2.5 pr-3 text-[12.5px] text-ink"
                    >
                      {ro ? (
                        <span className={`h-2 w-2 rounded-full ${a[k] ? "bg-[#15803d]" : "bg-ink-subtle"}`} />
                      ) : (
                        <Toggle on={a[k]} onChange={(v) => setAgent(i, { [k]: v })} label={label} />
                      )}
                      <span className={ro && !a[k] ? "text-ink-subtle line-through" : ""}>{label}</span>
                    </span>
                  ))}
                </div>
              )}

              {!a.hosted && (
                <div className="mt-3 flex items-center gap-2 pl-11">
                  <KeyRound className="h-3.5 w-3.5 text-ink-subtle" />
                  <code className="rounded bg-[#f7f6f4] px-2 py-1 font-mono text-[11px] text-ink-muted">nsk_••••••••••••  (shown once, after launch)</code>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!ro && config.agents.length < 6 && (
        <div className="flex gap-4 border-t border-hairline px-5 py-3">
          <button onClick={() => setConfig((c) => ({ ...c, agents: [...c.agents, { name: `Agent ${c.agents.length + 1}`, type: "worker", hosted: false, canRequest: true, canAutoPay: true, canSwap: true }] }))} className="flex items-center gap-1.5 text-[13px] text-indigo hover:underline">
            <Plus className="h-3.5 w-3.5" /> Worker agent
          </button>
          {!config.agents.some((a) => a.type === "watchdog") && (
            <button onClick={() => setConfig((c) => ({ ...c, agents: [...c.agents, { name: "Risk Agent", type: "watchdog", hosted: true, canRequest: false, canAutoPay: false, canSwap: false }] }))} className="flex items-center gap-1.5 text-[13px] text-indigo hover:underline">
              <Plus className="h-3.5 w-3.5" /> Risk watchdog
            </button>
          )}
        </div>
      )}
      <div className="border-t border-hairline px-5 py-4">
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-ink-subtle">MCP tools</p>
        <div className="overflow-hidden rounded-lg border border-hairline">
          <table className="w-full text-[12px]">
            <tbody>
              {MCP_TOOLS.map((t) => (
                <tr key={t.tool} className="border-b border-hairline/60 last:border-0">
                  <td className="px-3 py-2 font-mono text-[11px] text-ink">{t.tool}</td>
                  <td className="px-3 py-2 text-ink-muted">{t.who}</td>
                  <td className="px-3 py-2 text-ink-subtle">{t.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </SectionCard>
  );
}

/* --------------------------- §10 Review & sign ---------------------------- */
const SIGNATURES = [
  { step: 1, until: 2, title: "Team wallets", does: "A Privy server wallet for every member and agent, and a little gas" },
  { step: 3, until: 3, title: "Create treasury account", does: "Mints the Bloxchain account from your Privy wallet" },
  { step: 4, until: 6, title: "Guard config", does: "Registers the vault actions and allowlists the vault" },
  { step: 7, until: 7, title: "Roles", does: "Creates roles and permissions and adds every wallet" },
  { step: 8, until: 8, title: "Create vault", does: "Deploys the vault with your tokens, suppliers and swap rules" },
  { step: 9, until: 9, title: "Read back", does: "Checks everything on-chain before you fund it" },
];

/**
 * Starts the real onboarding: the backend signs every batch with your Privy embedded wallet (authorised by your
 * session) and the Relayer submits them. Progress comes from the backend; a failed run resumes where it stopped.
 */
export function ReviewSection({ config, businessId, setBusinessId, onDone }: { config: BusinessConfig; businessId?: string; setBusinessId: (id: string) => void; onDone: () => void }) {
  const { api, refresh, user } = usePortal();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const { status, restart } = useOnboarding(businessId, !!businessId);
  const problems = toPortalConfig(config).problems;
  const running = !!businessId && (!status || status.status === "running" || status.running);
  const done = status?.status === "done";
  const failed = status?.status === "failed";
  const at = status?.step ?? 0;

  async function start() {
    setBusy(true);
    setErr(undefined);
    try {
      // resuming a stopped run: send the settings it was started with (the form may be blank after a reload)
      const saved = failed ? (status as { setup?: unknown } | undefined)?.setup : undefined;
      const r = await api<{ businessId: string }>("onboard", { config: saved ?? toPortalConfig(config).config });
      setBusinessId(r.businessId);
      restart(); // poll progress again (a stopped run had ended polling)
      void refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard title="Review and sign" desc="Your Privy wallet signs each step; you approve once here. Role permissions can't be undone once granted, so check the team first.">
      <ol className="divide-y divide-hairline/70">
        {SIGNATURES.map((s) => {
          const complete = done || (businessId && at > s.until);
          const current = running && at >= s.step && at <= s.until;
          return (
            <li key={s.title} className="flex items-center gap-3 px-5 py-3.5">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${complete ? "bg-[#15803d] text-white" : current ? "border-2 border-indigo text-indigo" : "border border-hairline-strong text-ink-subtle"}`}>
                {complete ? <Check className="h-3.5 w-3.5" /> : current ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span className="text-[12px] font-semibold">{s.step}</span>}
              </span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="text-[13.5px] font-medium text-ink">{s.title}</span>
                <span className="text-[12px] text-ink-muted">{s.does}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {businessId && status?.log && status.log.length > 0 && (
        <pre className="max-h-40 overflow-auto border-t border-hairline bg-[#faf9f8] px-5 py-3 font-mono text-[10.5px] leading-relaxed text-ink-muted">
          {status.log.slice(-12).map((l) => l.line).join("\n")}
        </pre>
      )}
      <div className="border-t border-hairline px-5 py-4">
        {problems.length > 0 && !businessId && (
          <SoftWarning>
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{problems.join(" · ")}</span>
          </SoftWarning>
        )}
        {failed && (
          <p className="mb-3 flex items-start gap-1.5 text-[12.5px] text-[#b91c1c]">
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {status?.error}
          </p>
        )}
        {err && <p className="mb-3 text-[12.5px] text-[#b91c1c]">{err}</p>}
        {done ? (
          <button onClick={onDone} className="w-full rounded-lg bg-[#15803d] py-2.5 text-[13px] font-medium text-white hover:opacity-90">
            Treasury created — continue to Verify & fund →
          </button>
        ) : (
          <button
            disabled={busy || running || (problems.length > 0 && !failed) || !user?.wallet}
            onClick={start}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-ink py-2.5 text-[13px] font-medium text-paper hover:opacity-90 disabled:opacity-40"
          >
            {(busy || running) && <Loader2 className="h-4 w-4 animate-spin" />}
            {running ? "Creating your treasury… (2–4 min)" : failed ? "Resume where it stopped" : !user?.wallet ? "Waiting for your Privy wallet…" : "Sign with your wallet & create treasury"}
          </button>
        )}
      </div>
    </SectionCard>
  );
}

/* --------------------------- §11 Verify & fund ---------------------------- */
const GROUP_LABEL: Record<string, string> = { account: "Account", guard: "Guard", roles: "Roles", matrix: "Permission matrix", vault: "Vault" };

export function VerifySection({ businessId }: { businessId?: string }) {
  const { balances, isOwner, act, business } = usePortal();
  const id = businessId ?? business?.id;
  const { status, keys } = useOnboarding(id, !!id);
  const [funding, setFunding] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [copied, setCopied] = useState(false);
  const rb = status?.readBack;
  type Check = NonNullable<OnboardStatus["readBack"]>["checks"][number];
  const byGroup = new Map<string, Check[]>();
  for (const c of rb?.checks ?? []) byGroup.set(c.group, [...(byGroup.get(c.group) ?? []), c]);
  const groups = [...byGroup.entries()];
  const vault = status?.vault ?? business?.vault ?? "";
  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <SectionCard title="Read-back checklist" desc={rb ? `${rb.checks.length} on-chain checks, read from Base Sepolia after setup.` : "Runs at the end of setup."}>
        {!rb && <p className="px-5 py-6 text-[13px] text-ink-muted">{status?.status === "running" ? "Setup is still running…" : "No read-back yet."}</p>}
        <div className="divide-y divide-hairline/70">
          {groups.map(([g, checks]) => {
            const list = checks;
            const bad = list.filter((c) => !c.ok);
            return (
              <details key={g} className="px-5 py-3">
                <summary className="flex cursor-pointer list-none items-center justify-between">
                  <span className="flex items-center gap-2 text-[13.5px] text-ink">
                    {bad.length ? <XCircle className="h-4 w-4 text-[#b91c1c]" /> : <CheckCircle2 className="h-4 w-4 text-[#15803d]" />} {GROUP_LABEL[g] ?? g}
                  </span>
                  <span className="font-mono text-[11px] text-ink-subtle">{list.length - bad.length} / {list.length} passed</span>
                </summary>
                <ul className="mt-2 space-y-1">
                  {list.map((c) => (
                    <li key={c.name} className="flex items-start gap-2 font-mono text-[11px] text-ink-muted">
                      {c.ok ? <Check className="mt-0.5 h-3 w-3 shrink-0 text-[#15803d]" /> : <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-[#b91c1c]" />}
                      <span>{c.name}{c.detail ? ` · ${c.detail}` : ""}</span>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
        {rb && (
          <div className={`flex items-center gap-2 border-t border-hairline px-5 py-3 text-[13px] ${rb.ok ? "bg-[#f0f7f2] text-[#15803d]" : "bg-[#fdeaea] text-[#b91c1c]"}`}>
            {rb.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            {rb.ok ? `All ${rb.checks.length} checks passed` : `${rb.failed.length} of ${rb.checks.length} checks failed`}
          </div>
        )}
      </SectionCard>
      <div className="flex flex-col gap-5">
        {keys.length > 0 && (
          <SectionCard title="Agent API keys" desc="Give each to its MCP server. Shown once.">
            <div className="px-5 pb-4">
              <KeyReveal keys={keys} />
            </div>
          </SectionCard>
        )}
        <SectionCard title="Fund the vault" desc="Deposits are open to anyone: send tokens to the vault address.">
          <div className="flex gap-4 px-5 py-4">
            <span className="grid h-20 w-20 shrink-0 place-items-center rounded-lg border border-hairline bg-[#faf9f8] text-ink-subtle">
              <QrCode className="h-10 w-10" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] uppercase tracking-wide text-ink-subtle">Vault address</p>
              <button
                onClick={() => {
                  void navigator.clipboard.writeText(vault);
                  setCopied(true);
                }}
                className="mt-0.5 flex max-w-full items-center gap-1.5 truncate font-mono text-[12px] text-ink hover:text-indigo"
              >
                <span className="truncate">{vault || "—"}</span> {copied ? <Check className="h-3 w-3 text-[#15803d]" /> : <Copy className="h-3 w-3" />}
              </button>
              <div className="mt-2 space-y-1">
                {TOKENS.map((t) => {
                  const b = balances.find((x) => x.token === t);
                  return (
                    <div key={t} className="flex justify-between font-mono text-[11px]">
                      <span className="text-ink-subtle">{t}</span>
                      <span className="tabular text-ink">{b?.balance.toLocaleString() ?? 0}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          {isOwner && vault && (
            <div className="border-t border-hairline px-5 py-3">
              <button
                disabled={funding}
                onClick={async () => {
                  setFunding(true);
                  try {
                    setMsg((await act<{ next: string }>("faucet", { businessId: id })).next);
                  } catch (e) {
                    setMsg((e as Error).message);
                  } finally {
                    setFunding(false);
                  }
                }}
                className="flex items-center gap-1.5 rounded-lg border border-hairline px-3 py-1.5 font-mono text-[11px] uppercase text-ink hover:border-indigo disabled:opacity-50"
              >
                {funding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Circle className="h-3.5 w-3.5" />} Add testnet funds
              </button>
              {msg && <p className="mt-2 text-[12px] text-ink-muted">{msg}</p>}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}

/* ---------------------- Platform values (read-only §15) ------------------- */

export function PlatformValues() {
  return (
    <SectionCard title="Platform values" desc="Fixed by notSlack. Shown for reference.">
      <dl className="grid gap-px bg-hairline sm:grid-cols-2">
        {PLATFORM_VALUES.map((v) => (
          <div key={v.label} className="flex flex-col gap-0.5 bg-white px-5 py-3">
            <dt className="font-mono text-[10px] uppercase tracking-wide text-ink-subtle">{v.label}</dt>
            <dd className="text-[13px] text-ink">{v.value}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}
