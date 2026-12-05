"use client";

import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { BusinessConfig } from "../../lib/treasury-data";
import { BADGE_META, type ChangeBadge } from "../../lib/treasury-data";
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

// Section keys that can be edited, and the badge that governs saving them.
type SectionKey = "basics" | "tokens" | "suppliers" | "swaps" | "slack" | "team" | "agents";

type Pending = { section: string; summary: string };

export function ConfigSettings({ config, setConfig }: Props) {
  const [editing, setEditing] = useState<SectionKey | null>(null);
  // snapshot taken when a section enters edit mode, for Cancel.
  const [snapshot, setSnapshot] = useState<BusinessConfig | null>(null);
  const [pending, setPending] = useState<Pending[]>([
    { section: "USDC one-click limit", summary: "500 USDC → 750 USDC" },
  ]);

  // Which sections carry a 24h-veto badge → saving them creates a pending change
  // instead of applying instantly (doc §12).
  const VETO_SECTIONS: Record<SectionKey, boolean> = {
    basics: false, // mixed; treated as instant for the demo (name/admin/guardians are instant)
    tokens: true,
    suppliers: true,
    swaps: true,
    slack: false,
    team: false,
    agents: false,
  };

  const beginEdit = (key: SectionKey) => {
    setSnapshot(structuredClone(config));
    setEditing(key);
  };
  const cancelEdit = () => {
    if (snapshot) setConfig(snapshot);
    setSnapshot(null);
    setEditing(null);
  };
  const saveEdit = (key: SectionKey, label: string) => {
    if (VETO_SECTIONS[key]) {
      // changes wait the veto window — revert the live value, queue a pending change
      if (snapshot) setConfig(snapshot);
      setPending((p) => [{ section: label, summary: "Edited — awaiting 24h veto window" }, ...p]);
    }
    // instant sections keep whatever was typed
    setSnapshot(null);
    setEditing(null);
  };

  const controls = (key: SectionKey, label: string): CardControls => ({
    editable: true,
    editing: editing === key,
    onEdit: () => beginEdit(key),
    onSave: () => saveEdit(key, label),
    onCancel: cancelEdit,
  });
  const ro = (key: SectionKey) => editing !== key;

  const p = (key: SectionKey, label: string) => ({
    config,
    setConfig,
    mode: "settings" as const,
    readOnly: ro(key),
    card: controls(key, label),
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
        <span className="font-medium text-ink">Edit</span> on a section to change it — veto-window fields queue a pending change on save; instant fields apply once the owner signs.
      </p>

      {/* pending-change cards (§12) */}
      {pending.map((pc, i) => (
        <div key={`${pc.section}-${i}`} className="rounded-xl border border-indigo/40 bg-indigo/[0.04] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-indigo" />
              <div>
                <p className="text-[13.5px] font-medium text-ink">Pending change · {pc.section}</p>
                <p className="mt-0.5 text-[12.5px] text-ink-muted">
                  <span className="font-mono">{pc.summary}</span> · requested by Arjun · releases in{" "}
                  <span className="tabular font-mono text-indigo">23h 41m</span>
                </p>
              </div>
            </div>
            <button onClick={() => setPending((p) => p.filter((_, j) => j !== i))} aria-label="Dismiss" className="text-ink-subtle hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex gap-2 pl-7">
            <button className="flex items-center gap-1.5 rounded-lg border border-[#b91c1c]/40 px-3 py-1.5 font-mono text-[11px] uppercase text-[#b91c1c] hover:bg-[#fdeaea]">
              <X className="h-3 w-3" /> Veto
            </button>
            <button className="flex items-center gap-1.5 rounded-lg border border-hairline px-3 py-1.5 font-mono text-[11px] uppercase text-ink-subtle" disabled title="Available after the countdown">
              <Check className="h-3 w-3" /> Apply (after window)
            </button>
          </div>
        </div>
      ))}

      {/* all sections, settings mode — read-only until each section's Edit */}
      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <BasicsSection {...p("basics", "Business basics")} />
          <SuppliersSection {...p("suppliers", "Suppliers & auto-pay")} />
          <SwapsSection {...p("swaps", "Swaps")} />
          <SlackSection {...p("slack", "Slack")} />
        </div>
        <div className="space-y-5">
          <TokensSection {...p("tokens", "Token limits")} />
          <TeamSection {...p("team", "Team & roles")} />
          <AgentsSection {...p("agents", "AI agents")} />
          <PlatformValues />
        </div>
      </div>
    </div>
  );
}
