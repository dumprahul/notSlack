"use client";

import { useState } from "react";
import {
  ROLE_CATALOG,
  type RoleCode,
  type AgentConfig,
  MEMBERS,
  TOKENS,
  BALANCES,
  PLATFORM_VALUES,
  BUSINESS,
} from "../../lib/treasury-data";
import { SectionCard, FieldRow, TextField, Toggle, SoftWarning, BoolPill, ReadValue } from "./primitives";
import type { SectionProps } from "./sections-core";
import {
  MessageSquare,
  AlertTriangle,
  Check,
  KeyRound,
  RefreshCw,
  Bot,
  ShieldAlert,
  CheckCircle2,
  Circle,
  QrCode,
  Copy,
} from "lucide-react";

/* ------------------------------- §7 Slack --------------------------------- */

export function SlackSection({ config, setConfig, mode, readOnly, card }: SectionProps) {
  const ro = !!readOnly;
  return (
    <SectionCard title="Slack" desc="Where approval cards, veto countdowns and agent FYIs appear. Connect Slack before assigning the team — wallets are created from Slack user IDs." {...card}>
      <FieldRow label="Connect Slack">
        {ro ? (
          <BoolPill on onLabel="Connected" />
        ) : (
          <button className="flex items-center gap-2 rounded-lg bg-[#4A154B] px-3.5 py-2 text-[13px] font-medium text-white hover:opacity-90">
            <MessageSquare className="h-4 w-4" /> Add to Slack
          </button>
        )}
      </FieldRow>
      <FieldRow label="Approvals channel" hint="One per business." badge={mode === "settings" ? "instant" : undefined}>
        {ro ? <ReadValue mono>{config.slackChannel}</ReadValue> : <TextField value={config.slackChannel} mono onChange={(v) => setConfig((c) => ({ ...c, slackChannel: v }))} />}
      </FieldRow>
      <FieldRow label="Bot name" badge={mode === "settings" ? "locked" : undefined}>
        <span className="rounded-lg border border-hairline bg-[#f7f6f4] px-3 py-1.5 font-mono text-[12px] text-ink-muted">nS Treasury</span>
      </FieldRow>
    </SectionCard>
  );
}

/* --------------------------- §8 Team and roles ---------------------------- */

export function TeamSection({ mode }: SectionProps) {
  // demo: derived counts from the seeded members
  const count = (code: RoleCode) => MEMBERS.filter((m) => m.roles.includes(code)).length;
  const missing = ROLE_CATALOG.filter((r) => (r.code === "FAST_APPROVER" || r.code === "VETOER" || r.code === "GUARDIAN") && count(r.code) === 0);

  return (
    <SectionCard title="Team and roles" desc="Pick people from Slack and tick roles. A wallet is created for each automatically. Changes take effect immediately after the owner signs.">
      {/* members come from Slack user IDs — managing them is gated on Slack
          being connected (doc §2: Slack before Team), so this stays read-only. */}
      <div className="flex items-center gap-2 border-b border-hairline bg-[#faf9f8] px-5 py-2.5 text-[12px] text-ink-muted">
        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
        Connect Slack to add or remove people — wallets are created from Slack user IDs.
      </div>
      <div className="divide-y divide-hairline/70">
        {ROLE_CATALOG.map((r) => {
          const n = count(r.code);
          const holders = MEMBERS.filter((m) => m.roles.includes(r.code));
          return (
            <div key={r.code} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 sm:max-w-[55%]">
                <span className="flex items-center gap-2">
                  <span className="text-[13.5px] font-medium text-ink">{r.label}</span>
                  <span className="font-mono text-[10px] uppercase text-ink-subtle">{n} / {r.max}</span>
                </span>
                <p className="mt-0.5 text-[12px] text-ink-muted">{r.can}</p>
              </div>
              <span className="flex flex-wrap justify-end gap-1.5">
                {holders.map((h) => (
                  <span key={h.name} className="rounded-md bg-indigo/8 px-2 py-1 text-[11px] font-medium text-indigo">{h.name}</span>
                ))}
                {holders.length === 0 && <span className="text-[12px] text-ink-subtle">—</span>}
              </span>
            </div>
          );
        })}
      </div>
      {missing.length > 0 && (
        <div className="px-5 pb-4">
          <SoftWarning>
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            No {missing.map((m) => m.label.toLowerCase()).join(", ")} set. The vault needs at least one of each to operate safely.
          </SoftWarning>
        </div>
      )}
      {mode === "settings" && (
        <p className="border-t border-hairline px-5 py-3 text-[12px] text-ink-muted">
          Team changes skip the veto window — they take effect instantly once the owner signs, and every change is posted in Slack.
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
    <SectionCard title="AI agents" desc="Agents request payments and do tiny auto-payments and swaps inside caps. They never hold keys. Up to 5 worker agents." {...card}>
      <div className="divide-y divide-hairline/70">
        {config.agents.map((a, i) => {
          const watchdog = a.type === "watchdog";
          const caps = [["canRequest", "Can request payments"], ["canAutoPay", "Can auto-pay"], ["canSwap", "Can swap"]] as const;
          return (
            <div key={a.name} className="px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className={`grid h-8 w-8 place-items-center rounded-lg ${watchdog ? "bg-[#b91c1c]/10 text-[#b91c1c]" : "bg-indigo/10 text-indigo"}`}>
                  {watchdog ? <ShieldAlert className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="text-[14px] font-medium text-ink">{a.name}</span>
                  <span className="font-mono text-[10px] uppercase text-ink-subtle">
                    {watchdog ? "Risk watchdog · VETOER + GUARDIAN" : "Worker · AI_AGENT"} · {a.hosted ? "Hosted by notSlack" : "Own (MCP)"}
                  </span>
                </span>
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
                  <code className="rounded bg-[#f7f6f4] px-2 py-1 font-mono text-[11px] text-ink-muted">ns_live_••••••••••••  (shown once)</code>
                  {!ro && (
                    <button className="flex items-center gap-1 text-[11px] text-indigo hover:underline"><RefreshCw className="h-3 w-3" /> Regenerate</button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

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
  { step: "Create treasury account", does: "Mints the Bloxchain account (owner's wallet pays a little gas we drip)", taps: "1 tap" },
  { step: "Guard config", does: "Registers the 15 actions and allowlists the vault", taps: "1–2 taps" },
  { step: "Roles", does: "Creates roles, permissions and adds wallets", taps: "1–2 taps" },
  { step: "Create vault", does: "Deploys the vault with the rules from the steps above", taps: "1 tap" },
];

export function ReviewSection({ onCreate }: { onCreate?: () => void }) {
  const [signed, setSigned] = useState<number>(0);
  const done = signed >= SIGNATURES.length;
  return (
    <SectionCard title="Review and sign" desc="Sign with your passkey. Role permissions (gates) cannot be undone once granted — check the team before signing.">
      <ol className="divide-y divide-hairline/70">
        {SIGNATURES.map((s, i) => {
          const complete = i < signed;
          const current = i === signed;
          return (
            <li key={s.step} className="flex items-center gap-3 px-5 py-3.5">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${complete ? "bg-[#15803d] text-white" : current ? "border-2 border-indigo text-indigo" : "border border-hairline-strong text-ink-subtle"}`}>
                {complete ? <Check className="h-3.5 w-3.5" /> : <span className="text-[12px] font-semibold">{i + 1}</span>}
              </span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="text-[13.5px] font-medium text-ink">{s.step}</span>
                <span className="text-[12px] text-ink-muted">{s.does}</span>
              </span>
              <span className="shrink-0 font-mono text-[10px] uppercase text-ink-subtle">{s.taps}</span>
            </li>
          );
        })}
      </ol>
      <div className="border-t border-hairline px-5 py-4">
        {done ? (
          <button onClick={onCreate} className="w-full rounded-lg bg-[#15803d] py-2.5 text-[13px] font-medium text-white hover:opacity-90">
            Vault created — continue to Verify & fund →
          </button>
        ) : (
          <button onClick={() => setSigned((s) => s + 1)} className="w-full rounded-lg bg-ink py-2.5 text-[13px] font-medium text-paper hover:opacity-90">
            Sign with passkey · {signed} / {SIGNATURES.length}
          </button>
        )}
      </div>
    </SectionCard>
  );
}

/* --------------------------- §11 Verify & fund ---------------------------- */

const READBACK = [
  { group: "Account", checks: 4 },
  { group: "Guard", checks: 15 },
  { group: "Roles", checks: 12 },
  { group: "Permission matrix", checks: 30 },
  { group: "Vault", checks: 8 },
];

export function VerifySection() {
  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <SectionCard title="Readback checklist" desc="69 on-chain checks grouped below. Failures show a Fix action.">
        <div className="divide-y divide-hairline/70">
          {READBACK.map((r) => (
            <div key={r.group} className="flex items-center justify-between px-5 py-3">
              <span className="flex items-center gap-2 text-[13.5px] text-ink">
                <CheckCircle2 className="h-4 w-4 text-[#15803d]" /> {r.group}
              </span>
              <span className="font-mono text-[11px] text-ink-subtle">{r.checks} checks passed</span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 border-t border-hairline bg-[#f0f7f2] px-5 py-3 text-[13px] text-[#15803d]">
          <CheckCircle2 className="h-4 w-4" /> All 69 checks passed
        </div>
      </SectionCard>

      <div className="flex flex-col gap-5">
        <SectionCard title="$1 test payment" desc="Walk a requester and approver through a test in Slack.">
          <div className="flex items-center gap-3 px-5 py-4">
            <Circle className="h-4 w-4 text-ink-subtle" />
            <span className="text-[13px] text-ink-muted">Awaiting first test payment</span>
            <button className="ml-auto rounded-lg border border-hairline px-3 py-1.5 font-mono text-[11px] uppercase text-ink hover:border-indigo">Start test</button>
          </div>
        </SectionCard>

        <SectionCard title="Fund the vault" desc="Deposits are open to anyone.">
          <div className="flex gap-4 px-5 py-4">
            <span className="grid h-20 w-20 shrink-0 place-items-center rounded-lg border border-hairline bg-[#faf9f8] text-ink-subtle">
              <QrCode className="h-10 w-10" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] uppercase tracking-wide text-ink-subtle">Vault address</p>
              <button className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px] text-ink hover:text-indigo">
                {BUSINESS.vault} <Copy className="h-3 w-3" />
              </button>
              <div className="mt-2 space-y-1">
                {TOKENS.map((t) => {
                  const b = BALANCES.find((x) => x.token === t);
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
