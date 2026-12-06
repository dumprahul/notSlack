"use client";

import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { BusinessConfig } from "../../lib/treasury-data";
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
  ReviewSection,
  VerifySection,
} from "./sections-setup";
import { Check, ArrowRight, ArrowLeft } from "lucide-react";

type Props = {
  config: BusinessConfig;
  setConfig: Dispatch<SetStateAction<BusinessConfig>>;
  onDone: () => void;
  /** Resume an onboarding run that already started (opens on Review & sign). */
  businessId?: string;
};

const STEPS = [
  "Business basics",
  "Tokens & limits",
  "Suppliers",
  "Swaps",
  "Connect Slack",
  "Team",
  "Agents",
  "Review & sign",
  "Verify & fund",
];

export function ConfigWizard({ config, setConfig, onDone, businessId: resume }: Props) {
  const [businessId, setBusinessId] = useState<string | undefined>(resume);
  const [step, setStep] = useState(resume ? 7 : 0);
  const last = STEPS.length - 1;
  const p = { config, setConfig, mode: "wizard" as const };

  return (
    <div className="flex min-h-[calc(100vh-57px)] flex-col lg:flex-row">
      {/* stepper rail */}
      <nav className="shrink-0 border-b border-hairline bg-[#faf9f8] p-5 lg:w-64 lg:border-b-0 lg:border-r">
        <p className="mb-4 font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
          Set up your business · {step + 1} / {STEPS.length}
        </p>
        <ol className="flex gap-3 overflow-x-auto lg:flex-col lg:gap-1 lg:overflow-visible">
          {STEPS.map((label, i) => {
            const done = i < step;
            const current = i === step;
            return (
              <li key={label}>
                <button
                  onClick={() => setStep(businessId && i < 7 ? step : i)}
                  className={`flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                    current ? "bg-ink text-paper" : "text-ink-muted hover:bg-black/[0.04]"
                  }`}
                >
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${
                    done ? "bg-[#15803d] text-white" : current ? "bg-paper text-ink" : "border border-hairline-strong text-ink-subtle"
                  }`}>
                    {done ? <Check className="h-3 w-3" /> : i + 1}
                  </span>
                  {label}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* step body */}
      <div className="min-w-0 flex-1 p-5 md:p-8">
        <div className="mx-auto max-w-3xl space-y-5">
          {step === 0 && <BasicsSection {...p} />}
          {step === 1 && <TokensSection {...p} />}
          {step === 2 && <SuppliersSection {...p} />}
          {step === 3 && <SwapsSection {...p} />}
          {step === 4 && <SlackSection {...p} />}
          {step === 5 && <TeamSection {...p} />}
          {step === 6 && <AgentsSection {...p} />}
          {step === 7 && <ReviewSection config={config} businessId={businessId} setBusinessId={setBusinessId} onDone={() => setStep(last)} />}
          {step === 8 && <VerifySection businessId={businessId} />}

          {/* nav buttons (hidden on Review — it owns its own CTA) */}
          {step !== 7 && (
            <div className="flex items-center justify-between pt-2">
              <button
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                disabled={step === 0 || (!!businessId && step <= 7)}
                className="flex items-center gap-1.5 rounded-lg border border-hairline px-4 py-2 text-[13px] text-ink-muted hover:border-hairline-strong disabled:opacity-40"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
              {step === last ? (
                <button onClick={onDone} className="flex items-center gap-1.5 rounded-lg bg-[#15803d] px-4 py-2 text-[13px] font-medium text-white hover:opacity-90">
                  Finish setup <Check className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button onClick={() => setStep((s) => Math.min(last, s + 1))} className="flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-paper hover:opacity-90">
                  Continue <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
