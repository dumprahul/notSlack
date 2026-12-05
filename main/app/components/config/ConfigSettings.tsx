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
import { Hourglass, X, Check } from "lucide-react";

type Props = {
  config: BusinessConfig;
  setConfig: Dispatch<SetStateAction<BusinessConfig>>;
};

type SectionKey = "basics" | "tokens" | "suppliers" | "swaps" | "slack" | "team" | "agents";

// Which sections carry a 24h-veto badge → saving them queues a pending change
// (the new value stays on screen but is marked pending) instead of applying
// instantly. Instant sections (basics/agents/slack/team) just persist. (doc §12)
const VETO: Record<SectionKey, boolean> = {
  basics: false,
  tokens: true,
  suppliers: true,
  swaps: true,
  slack: false,
  team: false,
  agents: false,
};

// A queued veto-window change: holds the pre-edit snapshot so Veto can revert,
// plus a human diff of exactly what changed.
type Pending = { key: SectionKey; label: string; diff: string[]; before: BusinessConfig };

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
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [snapshot, setSnapshot] = useState<BusinessConfig | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);

  const beginEdit = (key: SectionKey) => {
    setSnapshot(structuredClone(config));
    setEditing(key);
  };
  const cancelEdit = () => {
    if (snapshot) setConfig(snapshot); // discard typed changes
    setSnapshot(null);
    setEditing(null);
  };
  const saveEdit = (key: SectionKey, label: string) => {
    if (VETO[key] && snapshot) {
      const diff = diffSection(key, snapshot, config);
      if (diff.length > 0) {
        // keep the NEW value on screen (marked pending); replace any existing
        // card for this section rather than stacking.
        setPending((p) => [{ key, label, diff, before: snapshot }, ...p.filter((x) => x.key !== key)]);
      }
    }
    // instant sections: typed value already persisted in `config`
    setSnapshot(null);
    setEditing(null);
  };

  // Veto → roll this section back to the pre-change snapshot values.
  const vetoPending = (pc: Pending) => {
    setConfig((c) => rollbackSection(pc.key, c, pc.before));
    setPending((p) => p.filter((x) => x.key !== pc.key));
  };
  // Apply → the change is already live; just clear the pending card.
  const applyPending = (pc: Pending) => setPending((p) => p.filter((x) => x.key !== pc.key));

  const controls = (key: SectionKey): CardControls => ({
    editable: true,
    editing: editing === key,
    onEdit: () => beginEdit(key),
    onSave: () => saveEdit(key, labelFor(key)),
    onCancel: cancelEdit,
  });

  const p = (key: SectionKey) => ({
    config,
    setConfig,
    mode: "settings" as const,
    readOnly: editing !== key,
    card: controls(key),
    pendingDiff: pending.find((x) => x.key === key)?.diff,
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

      {/* live pending-change cards — one per section, with the real diff */}
      {pending.map((pc) => (
        <div key={pc.key} className="rounded-xl border border-indigo/40 bg-indigo/[0.04] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-indigo" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-ink">Pending change · {pc.label}</p>
                <ul className="mt-1 space-y-0.5">
                  {pc.diff.map((d) => (
                    <li key={d} className="font-mono text-[12px] text-ink-muted">{d}</li>
                  ))}
                </ul>
                <p className="mt-1 text-[12px] text-ink-subtle">
                  requested by Arjun · releases in <span className="tabular font-mono text-indigo">23h 41m</span>
                </p>
              </div>
            </div>
          </div>
          <div className="mt-3 flex gap-2 pl-7">
            <button
              onClick={() => vetoPending(pc)}
              className="flex items-center gap-1.5 rounded-lg border border-[#b91c1c]/40 px-3 py-1.5 font-mono text-[11px] uppercase text-[#b91c1c] hover:bg-[#fdeaea]"
            >
              <X className="h-3 w-3" /> Veto
            </button>
            <button
              onClick={() => applyPending(pc)}
              className="flex items-center gap-1.5 rounded-lg border border-hairline px-3 py-1.5 font-mono text-[11px] uppercase text-ink-muted hover:border-ink hover:text-ink"
              title="Demo: applies now. On-chain this unlocks after the countdown."
            >
              <Check className="h-3 w-3" /> Apply
            </button>
          </div>
        </div>
      ))}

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

// Restore only the edited section's fields from a snapshot (Veto).
function rollbackSection(key: SectionKey, cur: BusinessConfig, before: BusinessConfig): BusinessConfig {
  switch (key) {
    case "tokens":
      return { ...cur, tokens: structuredClone(before.tokens) };
    case "suppliers":
      return { ...cur, suppliers: structuredClone(before.suppliers), autoPayEnabled: before.autoPayEnabled };
    case "swaps":
      return {
        ...cur,
        pools: structuredClone(before.pools),
        maxSlippageBps: before.maxSlippageBps,
        maxAgentSwapsPerDay: before.maxAgentSwapsPerDay,
      };
    default:
      return cur;
  }
}
