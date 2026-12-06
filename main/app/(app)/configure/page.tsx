"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppTopbar } from "../../components/app/AppTopbar";
import { type BusinessConfig, type PoolPair, type Token } from "../../lib/treasury-data";
import { usePortal } from "../../lib/portal";
import { useOnboarding } from "../../lib/onboarding";
import { blankConfig } from "../../lib/wizard";
import { ConfigWizard } from "../../components/config/ConfigWizard";
import { ConfigSettings } from "../../components/config/ConfigSettings";
import { Wand2, SlidersHorizontal, ShieldCheck, ArrowRight, Loader2 } from "lucide-react";

type View = "settings" | "wizard";
const PAIR: Record<string, PoolPair> = { ETH_USDC: "ETH / USDC", ETH_OpenUSD: "ETH / OpenUSD", USDC_OpenUSD: "USDC / OpenUSD" };

/** The live business as a BusinessConfig: policies, suppliers, pools and team from chain + DB, the rest from setup. */
function useLiveConfig(): BusinessConfig | undefined {
  const { live, business, overview, policies, suppliers, members, team } = usePortal();
  const { status } = useOnboarding(business?.id, live && business?.role === "owner", false);
  return useMemo(() => {
    if (!live || !overview || !business) return undefined;
    const setup = (status as { setup?: Partial<BusinessConfig> & { maxSlippageBps?: number; maxAgentSwapsPerDay?: number; recovery?: string } } | undefined)?.setup;
    const base = blankConfig();
    const pools = { ...base.pools };
    for (const p of overview.swapGuard.pools) if (p.guarded && PAIR[p.name]) pools[PAIR[p.name]] = { staff: p.staffAllowed, agent: p.agentAllowed };
    return {
      ...base,
      name: business.name,
      slug: business.slug,
      recovery: setup?.recovery ?? "",
      admin: "Owner",
      timeLockSec: Number(overview.timeLock.seconds),
      tokens: policies as Record<Token, BusinessConfig["tokens"][Token]>,
      suppliers,
      autoPayEnabled: overview.autoPayEnabled,
      pools,
      maxSlippageBps: setup?.maxSlippageBps ?? base.maxSlippageBps,
      maxAgentSwapsPerDay: setup?.maxAgentSwapsPerDay ?? base.maxAgentSwapsPerDay,
      roles: members.filter((m) => m.kind === "member"),
      agents: team
        .filter((t) => t.kind === "agent" && t.status === "active")
        .map((t) => ({ name: t.name, type: t.roles.includes("AI_AGENT") ? ("worker" as const) : ("watchdog" as const), hosted: !t.roles.includes("AI_AGENT"), canRequest: t.roles.includes("AI_AGENT"), canAutoPay: t.roles.includes("AI_AGENT"), canSwap: t.roles.includes("AI_AGENT") })),
    };
  }, [live, overview, business, status, policies, suppliers, members, team]);
}

export default function ConfigurePage() {
  return (
    <Suspense>
      <Configure />
    </Suspense>
  );
}

function Configure() {
  const params = useSearchParams();
  const fresh = params.get("new") === "1";
  const { ready, live, business, isOwner, user } = usePortal();
  const liveConfig = useLiveConfig();
  const [config, setConfig] = useState<BusinessConfig>(() => blankConfig());
  const [view, setView] = useState<View>("settings");
  const [seeded, setSeeded] = useState<string>();

  // settings view edits a copy of the live config; re-seed when the business changes
  useEffect(() => {
    if (live && liveConfig && seeded !== business?.id) {
      setConfig(liveConfig);
      setSeeded(business?.id);
    }
  }, [live, liveConfig, business?.id, seeded]);
  useEffect(() => {
    if (!live && !seeded) setConfig(blankConfig(user?.email));
  }, [live, seeded, user?.email]);

  if (!ready)
    return (
      <>
        <AppTopbar greeting="Configurations" />
        <div className="grid min-h-[60vh] place-items-center"><Loader2 className="h-5 w-5 animate-spin text-ink-subtle" /></div>
      </>
    );

  // a run in progress (or stopped) for the selected business: back to Review & sign, which resumes
  const resuming = !fresh && business && isOwner && (business.onboarding === "running" || business.onboarding === "failed") ? business.id : undefined;
  if (resuming)
    return (
      <>
        <AppTopbar greeting="Configurations" />
        <ConfigWizard config={config} setConfig={setConfig} businessId={resuming} onDone={() => setView("settings")} />
      </>
    );

  if (!live || fresh) {
    if (business && !isOwner && !fresh)
      return (
        <>
          <AppTopbar greeting="Configurations" />
          <p className="p-8 text-[14px] text-ink-muted">Only the owner configures {business.name}.</p>
        </>
      );
    if (view !== "wizard")
      return (
        <>
          <AppTopbar greeting="Configurations" />
          <GetStarted onStart={() => setView("wizard")} />
        </>
      );
    return (
      <>
        <AppTopbar greeting="Configurations" />
        <ConfigWizard config={config} setConfig={setConfig} onDone={() => (window.location.href = "/dashboard")} />
      </>
    );
  }

  return (
    <>
      <AppTopbar greeting="Configurations" />
      {isOwner ? (
        <ConfigSettings config={config} setConfig={setConfig} />
      ) : (
        <div className="p-8 text-[14px] text-ink-muted">Only the owner changes the configuration. Current limits are on the Treasury page.</div>
      )}
    </>
  );
}

function GetStarted({ onStart }: { onStart: () => void }) {
  return (
    <div className="grid min-h-[calc(100vh-57px)] place-items-center p-6">
      <div className="w-full max-w-xl text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-indigo/10 text-indigo">
          <SlidersHorizontal className="h-7 w-7" />
        </span>
        <h1 className="mt-5 text-[26px] font-semibold tracking-tight text-ink">Set up your business</h1>
        <p className="mx-auto mt-3 max-w-md text-[14.5px] leading-relaxed text-ink-muted">
          Before anything can move, notSlack needs your money rules — written once, on-chain.
          You&apos;ll set your tokens and limits, approved suppliers, swap pools, team roles and
          AI agents, then sign with your Privy wallet to create the vault. It takes a few minutes.
        </p>
        <div className="mx-auto mt-6 flex max-w-sm flex-col gap-2 text-left">
          {["Tokens, caps and daily budgets", "Approved suppliers and auto-pay", "Team roles, guardians and the veto window", "AI agents and their limits"].map((t) => (
            <span key={t} className="flex items-center gap-2.5 rounded-lg border border-hairline bg-white px-3.5 py-2.5 text-[13px] text-ink">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#15803d]/10 text-[#15803d]">
                <ShieldCheck className="h-3 w-3" />
              </span>
              {t}
            </span>
          ))}
        </div>
        <button onClick={onStart} className="mx-auto mt-7 flex items-center gap-2 rounded-xl bg-ink px-5 py-3 text-[14px] font-medium text-paper transition-opacity hover:opacity-90">
          <Wand2 className="h-4 w-4" /> Start setup wizard <ArrowRight className="h-4 w-4" />
        </button>
        <p className="mt-3 font-mono text-[11px] text-ink-subtle">Base Sepolia testnet · nothing leaves the vault except through the Bloxchain account.</p>
      </div>
    </div>
  );
}
