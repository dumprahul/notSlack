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

export function ConfigSettings({ config, setConfig }: Props) {
  const [dismissed, setDismissed] = useState(false);
  const p = { config, setConfig, mode: "settings" as const };

  return (
    <div className="space-y-5 p-5 md:p-8">
      {/* badge legend (§12) */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-hairline bg-white px-5 py-3.5">
        <span className="font-mono text-[10px] uppercase tracking-wider text-ink-subtle">Changing a setting after launch</span>
        {(Object.keys(BADGE_META) as ChangeBadge[]).map((k) => (
          <span key={k} className="flex items-center gap-2">
            <Badge kind={k} />
            <span className="hidden text-[12px] text-ink-muted sm:inline">{BADGE_META[k].blurb}</span>
          </span>
        ))}
      </div>

      {/* example pending-change card (§12) */}
      {!dismissed && (
        <div className="rounded-xl border border-indigo/40 bg-indigo/[0.04] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-indigo" />
              <div>
                <p className="text-[13.5px] font-medium text-ink">Pending change · USDC one-click limit</p>
                <p className="mt-0.5 text-[12.5px] text-ink-muted">
                  <span className="font-mono text-ink-subtle line-through">500 USDC</span>{" "}
                  <span className="font-mono">→ 750 USDC</span> · requested by Arjun · releases in{" "}
                  <span className="tabular font-mono text-indigo">23h 41m</span>
                </p>
              </div>
            </div>
            <button onClick={() => setDismissed(true)} aria-label="Dismiss" className="text-ink-subtle hover:text-ink">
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
      )}

      {/* all sections, settings mode */}
      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <BasicsSection {...p} />
          <SuppliersSection {...p} />
          <SwapsSection {...p} />
          <SlackSection {...p} />
        </div>
        <div className="space-y-5">
          <TokensSection {...p} />
          <TeamSection {...p} />
          <AgentsSection {...p} />
          <PlatformValues />
        </div>
      </div>
    </div>
  );
}
