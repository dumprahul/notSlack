"use client";

import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { BusinessConfig, Token, TokenPolicy, PoolPair } from "../../lib/treasury-data";
import { BADGE_META, TOKENS, POOLS, type ChangeBadge } from "../../lib/treasury-data";
import {
  BasicsSection,
  TokensSection,
  SuppliersSection,
  SwapsSection,
  type CardControls,
} from "./sections-core";
import {
  SlackSection,
  TeamSection,
  AgentsSection,
  PlatformValues,
} from "./sections-setup";
import { Badge } from "./primitives";
import { Hourglass, X, Check, Loader2 } from "lucide-react";
import { usePortal } from "../../lib/portal";

type Props = {
  config: BusinessConfig;
  setConfig: Dispatch<SetStateAction<BusinessConfig>>;
};

type SectionKey = "basics" | "tokens" | "suppliers" | "swaps" | "slack" | "team" | "agents";

// Which sections carry a 24h-veto badge → saving them queues a pending change
// (the new value stays on screen but is marked pending) instead of applying
// instantly. Instant sections (basics/agents/slack/team) just persist. (doc §12)


/** Sections whose save is a real on-chain owner change today. Others are read-only after launch. */
const LIVE_EDIT: Partial<Record<SectionKey, true>> = { tokens: true, swaps: true };
const SETTER_FNS = new Set(["setTokenPolicy", "setRecipient", "setAutoPay", "setPool", "setSwapParams", "unpause"]);
const FN_LABEL: Record<string, string> = { setTokenPolicy: "Token limits", setRecipient: "Supplier allow-list", setAutoPay: "Auto-pay", setPool: "Swap pool", setSwapParams: "Swap settings", unpause: "Unpause" };

// A queued veto-window change: holds the pre-edit snapshot so Veto can revert,
// plus a human diff of exactly what changed.


/* ---- per-section diff: compare the pre-edit snapshot to the saved config ---- */

const TOKEN_LIMIT_LABELS: Partial<Record<keyof TokenPolicy, string>> = {
  enabled: "enabled",
  fastCap: "one-click limit",
  dailyLimit: "daily budget",
  agentCap: "agent request limit",
  agentDailyLimit: "agent request daily",
  autoCap: "auto-pay limit",
  autoDailyLimit: "auto-pay daily",
  swapCap: "staff swap limit",
  dailySwapLimit: "staff swap daily",
  agentSwapCap: "agent swap limit",
  agentDailySwapLimit: "agent swap daily",
};

function diffSection(key: SectionKey, before: BusinessConfig, after: BusinessConfig): string[] {
  const out: string[] = [];
  const num = (n: number) => n.toLocaleString();

  if (key === "tokens") {
    TOKENS.forEach((t: Token) => {
      const a = before.tokens[t];
      const b = after.tokens[t];
      (Object.keys(TOKEN_LIMIT_LABELS) as (keyof TokenPolicy)[]).forEach((k) => {
        if (a[k] !== b[k]) {
          const name = TOKEN_LIMIT_LABELS[k];
          if (k === "enabled") out.push(`${t} ${b.enabled ? "enabled" : "disabled"}`);
          else out.push(`${t} ${name}: ${num(a[k] as number)} → ${num(b[k] as number)}`);
        }
      });
    });
  } else if (key === "suppliers") {
    if (before.autoPayEnabled !== after.autoPayEnabled)
      out.push(`Agent auto-pay ${after.autoPayEnabled ? "on" : "off"}`);
    after.suppliers.forEach((s, i) => {
      const a = before.suppliers[i];
      if (!a) return;
      if (a.autoPay !== s.autoPay) out.push(`${s.name} auto-pay ${s.autoPay ? "on" : "off"}`);
      if ((a.monthlyCap ?? 0) !== (s.monthlyCap ?? 0))
        out.push(`${s.name} cap: ${num(a.monthlyCap ?? 0)} → ${num(s.monthlyCap ?? 0)} ${s.token ?? "USDC"}`);
    });
  } else if (key === "swaps") {
    POOLS.forEach((p) => {
      const a = before.pools[p.pair as PoolPair];
      const b = after.pools[p.pair as PoolPair];
      if (a.staff !== b.staff) out.push(`${p.pair} staff ${b.staff ? "on" : "off"}`);
      if (a.agent !== b.agent) out.push(`${p.pair} agent ${b.agent ? "on" : "off"}`);
    });
    if (before.maxSlippageBps !== after.maxSlippageBps)
      out.push(`Max slippage: ${(before.maxSlippageBps / 100).toFixed(2)}% → ${(after.maxSlippageBps / 100).toFixed(2)}%`);
    if (before.maxAgentSwapsPerDay !== after.maxAgentSwapsPerDay)
      out.push(`Agent swaps/day: ${before.maxAgentSwapsPerDay} → ${after.maxAgentSwapsPerDay}`);
  }
  return out;
}

export function ConfigSettings({ config, setConfig }: Props) {
  const { act, requests } = usePortal();
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [snapshot, setSnapshot] = useState<BusinessConfig | null>(null);
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();

  const beginEdit = (key: SectionKey) => {
    setSnapshot(structuredClone(config));
    setEditing(key);
  };
  const cancelEdit = () => {
    if (snapshot) setConfig(snapshot); // discard typed changes
    setSnapshot(null);
    setEditing(null);
  };
  /** Save = one time-locked owner request per change, signed by the owner's Privy wallet. */
  const saveEdit = async (key: SectionKey) => {
    if (!snapshot) return;
    const diff = diffSection(key, snapshot, config);
    if (diff.length === 0) return cancelEdit();
    setBusy(key);
    setMsg(undefined);
    try {
      if (key === "tokens") {
        for (const t of TOKENS) {
          const a = snapshot.tokens[t], b = config.tokens[t];
          if (JSON.stringify(a) === JSON.stringify(b)) continue;
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { token: _t, ...policy } = b;
          await act("ownerChange", { change: { op: "setTokenPolicy", token: t, policy, reason: diffSection("tokens", snapshot, config).filter((d) => d.startsWith(t)).join("; ") } });
        }
      } else if (key === "swaps") {
        if (snapshot.maxSlippageBps !== config.maxSlippageBps || snapshot.maxAgentSwapsPerDay !== config.maxAgentSwapsPerDay)
          await act("ownerChange", { change: { op: "setSwapParams", maxSlippageBps: config.maxSlippageBps, maxAgentSwapsPerDay: config.maxAgentSwapsPerDay, reason: diff.join("; ") } });
      }
      setMsg({ ok: true, text: `${labelFor(key)}: requested on-chain. Vetoers have the time lock to stop it; then apply it here or on Requests.` });
      setSnapshot(null);
      setEditing(null);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };

  // Real pending owner changes from the request table.
  const pending = requests.filter((r) => SETTER_FNS.has(r.fn) && r.status === "TIMELOCK");
  const run = async (id: string, action: string) => {
    setBusy(id);
    setMsg(undefined);
    try {
      const r = await act<{ next?: string }>(action, { requestId: id });
      setMsg({ ok: true, text: r.next ?? "done" });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };

  const controls = (key: SectionKey): CardControls => ({
    editable: !!LIVE_EDIT[key] && !busy,
    editing: editing === key,
    onEdit: () => beginEdit(key),
    onSave: () => void saveEdit(key),
    onCancel: cancelEdit,
  });

  const p = (key: SectionKey) => ({
    config,
    setConfig,
    mode: "settings" as const,
    readOnly: editing !== key,
    card: controls(key),
    pendingDiff: undefined as string[] | undefined,
  });

  return (
    <div className="space-y-5 p-5 md:p-8">
      {/* badge legend (§12) */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-hairline bg-white px-5 py-3.5">
        <span className="font-mono text-[10px] uppercase tracking-wider text-ink-subtle">Changing a setting after launch</span>
        {(Object.keys(BADGE_META) as ChangeBadge[]).map((k) => (
          <span key={k} className="flex items-center gap-2">
            <Badge kind={k} />
            <span className="hidden text-[12px] text-ink-muted lg:inline">{BADGE_META[k].blurb}</span>
          </span>
        ))}
      </div>

      <p className="rounded-lg border border-hairline bg-[#faf9f8] px-4 py-2.5 text-[12.5px] text-ink-muted">
        Fields are locked by default so nothing changes by accident. Press{" "}
        <span className="font-medium text-ink">Edit</span> on a section to change it. Instant fields apply once the owner signs;
        veto-window fields show the new value but hold it in a pending change for 24h, so anyone can stop it.
      </p>

      {msg && <p className={`rounded-lg border px-4 py-2.5 text-[12.5px] ${msg.ok ? "border-[#15803d]/30 bg-[#f0f7f2] text-[#15803d]" : "border-[#b91c1c]/30 bg-[#fdeaea] text-[#b91c1c]"}`}>{msg.text}</p>}
      {busy && editing && <p className="flex items-center gap-2 text-[12.5px] text-ink-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Signing with your Privy wallet…</p>}

      {/* real pending owner changes, from the request table */}
      {pending.map((pc) => {
        const args = (pc.raw?.details?.args as unknown[] | undefined) ?? [];
        const ready = !!pc.releaseAt && new Date(pc.releaseAt).getTime() <= Date.now();
        return (
          <div key={pc.uuid} className="rounded-xl border border-indigo/40 bg-indigo/[0.04] p-4">
            <div className="flex items-start gap-2.5">
              <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-indigo" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-ink">Pending change · {FN_LABEL[pc.fn] ?? pc.fn}</p>
                <p className="mt-1 font-mono text-[12px] text-ink-muted">{pc.raw?.reason ?? (args.length ? JSON.stringify(args).slice(0, 160) : pc.fn)}</p>
                <p className="mt-1 text-[12px] text-ink-subtle">
                  {ready ? "Veto window over: ready to apply" : `Vetoable until ${new Date(pc.releaseAt ?? "").toLocaleString()}`}
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2 pl-7">
              <button
                disabled={!!busy}
                onClick={() => pc.uuid && run(pc.uuid, "ownerCancel")}
                className="flex items-center gap-1.5 rounded-lg border border-[#b91c1c]/40 px-3 py-1.5 font-mono text-[11px] uppercase text-[#b91c1c] hover:bg-[#fdeaea] disabled:opacity-40"
              >
                {busy === pc.uuid ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3" />} Cancel
              </button>
              <button
                disabled={!ready || !!busy}
                onClick={() => pc.uuid && run(pc.uuid, "ownerRelease")}
                className="flex items-center gap-1.5 rounded-lg border border-hairline px-3 py-1.5 font-mono text-[11px] uppercase text-ink-muted hover:border-ink hover:text-ink disabled:opacity-40"
                title={ready ? "Apply now" : "Unlocks when the veto window ends"}
              >
                <Check className="h-3 w-3" /> Apply
              </button>
            </div>
          </div>
        );
      })}

      {/* all sections, settings mode — read-only until each section's Edit */}
      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <BasicsSection {...p("basics")} />
          <SuppliersSection {...p("suppliers")} />
          <SwapsSection {...p("swaps")} />
          <SlackSection {...p("slack")} />
        </div>
        <div className="space-y-5">
          <TokensSection {...p("tokens")} />
          <TeamSection config={config} setConfig={setConfig} mode="settings" />
          <AgentsSection {...p("agents")} />
          <PlatformValues />
        </div>
      </div>
    </div>
  );
}

function labelFor(key: SectionKey): string {
  return {
    basics: "Business basics",
    tokens: "Token limits",
    suppliers: "Suppliers & auto-pay",
    swaps: "Swaps",
    slack: "Slack",
    team: "Team & roles",
    agents: "AI agents",
  }[key];
}
