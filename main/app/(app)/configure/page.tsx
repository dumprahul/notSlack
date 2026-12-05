"use client";

import { useState } from "react";
import { AppTopbar } from "../../components/app/AppTopbar";
import { BUSINESS_CONFIG, type BusinessConfig } from "../../lib/treasury-data";
import { useConfigured, setConfigured } from "../../lib/config-state";
import { ConfigWizard } from "../../components/config/ConfigWizard";
import { ConfigSettings } from "../../components/config/ConfigSettings";
import { Wand2, SlidersHorizontal, ShieldCheck, ArrowRight } from "lucide-react";

type View = "settings" | "wizard";

export default function ConfigurePage() {
  const configured = useConfigured();
  const [config, setConfig] = useState<BusinessConfig>(BUSINESS_CONFIG);
  // which view to show once configured; the wizard is also the first-run flow.
  const [view, setView] = useState<View>("settings");

  // ----- first run: blank slate with a single call to action -----
  if (!configured && view !== "wizard") {
    return (
      <>
        <AppTopbar greeting="Configurations" />
        <GetStarted onStart={() => setView("wizard")} />
      </>
    );
  }

  // ----- wizard (first run, or re-run from the toggle once configured) -----
  if (view === "wizard") {
    return (
      <>
        <AppTopbar
          greeting="Configurations"
          action={configured ? <ViewToggle view={view} setView={setView} /> : undefined}
        />
        <ConfigWizard
          config={config}
          setConfig={setConfig}
          onDone={() => {
            setConfigured(true);
            setView("settings");
          }}
        />
      </>
    );
  }

  // ----- configured: settings view, with the wizard reachable via the toggle -----
  return (
    <>
      <AppTopbar greeting="Configurations" action={<ViewToggle view={view} setView={setView} />} />
      <ConfigSettings config={config} setConfig={setConfig} />
    </>
  );
}

function ViewToggle({ view, setView }: { view: View; setView: (v: View) => void }) {
  return (
    <div className="flex rounded-lg border border-hairline bg-white p-0.5">
      <button
        onClick={() => setView("settings")}
        className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${
          view === "settings" ? "bg-ink text-paper" : "text-ink-muted hover:text-ink"
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" /> Settings
      </button>
      <button
        onClick={() => setView("wizard")}
        className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${
          view === "wizard" ? "bg-ink text-paper" : "text-ink-muted hover:text-ink"
        }`}
      >
        <Wand2 className="h-3.5 w-3.5" /> Setup wizard
      </button>
    </div>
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
          AI agents, then sign to create the vault. It takes a few minutes.
        </p>

        <div className="mx-auto mt-6 flex max-w-sm flex-col gap-2 text-left">
          {[
            "Tokens, caps and daily budgets",
            "Approved suppliers and auto-pay",
            "Team roles, guardians and the veto window",
            "AI agents and their limits",
          ].map((t) => (
            <span key={t} className="flex items-center gap-2.5 rounded-lg border border-hairline bg-white px-3.5 py-2.5 text-[13px] text-ink">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#15803d]/10 text-[#15803d]">
                <ShieldCheck className="h-3 w-3" />
              </span>
              {t}
            </span>
          ))}
        </div>

        <button
          onClick={onStart}
          className="mx-auto mt-7 flex items-center gap-2 rounded-xl bg-ink px-5 py-3 text-[14px] font-medium text-paper transition-opacity hover:opacity-90"
        >
          <Wand2 className="h-4 w-4" /> Start setup wizard <ArrowRight className="h-4 w-4" />
        </button>
        <p className="mt-3 font-mono text-[11px] text-ink-subtle">
          Nothing leaves the vault except through the Bloxchain account.
        </p>
      </div>
    </div>
  );
}
