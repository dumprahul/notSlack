"use client";

import { useState } from "react";
import { AppTopbar } from "../../components/app/AppTopbar";
import {
  BUSINESS_CONFIG,
  type BusinessConfig,
} from "../../lib/treasury-data";
import { ConfigWizard } from "../../components/config/ConfigWizard";
import { ConfigSettings } from "../../components/config/ConfigSettings";
import { Wand2, SlidersHorizontal } from "lucide-react";

type Mode = "wizard" | "settings";

export default function ConfigurePage() {
  // One source of truth for the whole config; both modes read & write it.
  const [config, setConfig] = useState<BusinessConfig>(BUSINESS_CONFIG);
  // Demo defaults to the after-launch settings view (vault already live);
  // the wizard is the first-run flow, reachable from the toggle.
  const [mode, setMode] = useState<Mode>("settings");

  return (
    <>
      <AppTopbar
        greeting="Configurations"
        action={
          <div className="flex rounded-lg border border-hairline bg-white p-0.5">
            <button
              onClick={() => setMode("settings")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${
                mode === "settings" ? "bg-ink text-paper" : "text-ink-muted hover:text-ink"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" /> Settings
            </button>
            <button
              onClick={() => setMode("wizard")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${
                mode === "wizard" ? "bg-ink text-paper" : "text-ink-muted hover:text-ink"
              }`}
            >
              <Wand2 className="h-3.5 w-3.5" /> Setup wizard
            </button>
          </div>
        }
      />
      {mode === "wizard" ? (
        <ConfigWizard config={config} setConfig={setConfig} onDone={() => setMode("settings")} />
      ) : (
        <ConfigSettings config={config} setConfig={setConfig} />
      )}
    </>
  );
}
