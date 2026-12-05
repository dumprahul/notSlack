"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { POLICIES, TIMELOCK, BUSINESS, type Token } from "../../lib/treasury-data";
import { Clock, Pause, ShieldCheck, Lock } from "lucide-react";

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-hairline bg-white ${className}`}>{children}</section>;
}

const LIMIT_ROWS: { key: keyof typeof POLICIES.USDC; label: string }[] = [
  { key: "fastCap", label: "Fast cap (above → time lock)" },
  { key: "dailyLimit", label: "Daily limit" },
  { key: "agentCap", label: "Agent cap" },
  { key: "agentDailyLimit", label: "Agent daily limit" },
  { key: "autoCap", label: "Auto-pay cap" },
  { key: "autoDailyLimit", label: "Auto-pay daily limit" },
  { key: "swapCap", label: "Swap cap" },
  { key: "dailySwapLimit", label: "Daily swap limit" },
];

const GUARDRAILS = [
  "Maximum transaction amount",
  "Daily and monthly spending limits",
  "Approved recipient addresses",
  "Allowed tokens (USDC, OpenUSD, ETH)",
  "Per-agent spending permissions",
  "Allowed Uniswap v4 pools",
  "Slippage limits",
  "Time-based restrictions",
  "Emergency pause",
];

export default function SettingsPage() {
  const tokens = Object.keys(POLICIES) as Token[];
  return (
    <>
      <AppTopbar greeting="Settings" />
      <div className="grid gap-5 p-5 md:p-8 xl:grid-cols-[1.6fr_1fr]">
        {/* token policies */}
        <div className="flex flex-col gap-5">
          <Card>
            <div className="border-b border-hairline px-5 py-4">
              <h2 className="text-[17px] font-semibold text-ink">Token policies</h2>
              <p className="mt-1 text-[13px] text-ink-muted">
                Per-token limits enforced by the BusinessTreasury contract. Changing
                any value is a time-locked owner request.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-hairline text-ink-subtle">
                    <th className="px-5 py-2.5 font-mono text-[11px] font-normal uppercase tracking-wide">Limit</th>
                    {tokens.map((t) => (
                      <th key={t} className="px-3 py-2.5 text-right font-mono text-[11px] font-normal uppercase tracking-wide">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {LIMIT_ROWS.map((row) => (
                    <tr key={row.key} className="border-b border-hairline/70 last:border-0 hover:bg-black/[0.02]">
                      <td className="px-5 py-2.5 text-ink-muted">{row.label}</td>
                      {tokens.map((t) => (
                        <td key={t} className="tabular px-3 py-2.5 text-right font-medium text-ink">
                          {POLICIES[t][row.key].toLocaleString()}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* guardrails + controls */}
        <div className="flex flex-col gap-5">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-[#15803d]" /> Financial guardrails
            </h2>
            <p className="mt-1 text-[13px] text-ink-muted">Enforced by your BusinessTreasury contract.</p>
            <ul className="mt-4 space-y-2.5">
              {GUARDRAILS.map((g) => (
                <li key={g} className="flex items-start gap-2 text-[13.5px] text-ink">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo" />
                  {g}
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Clock className="h-4 w-4 text-indigo" /> Time lock
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
              Large payments and config changes clear after{" "}
              <span className="font-medium text-ink">{TIMELOCK.text}</span>. Allowed range: 1–90 days.
            </p>
            <button className="mt-4 w-full rounded-lg border border-hairline py-2 font-mono text-[12px] uppercase tracking-wide text-ink hover:border-ink">
              Change time lock
            </button>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Pause className="h-4 w-4 text-[#b91c1c]" /> Emergency pause
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
              Guardians can freeze every money function instantly. Unpausing is time-locked.
            </p>
            <button className="mt-4 w-full rounded-lg border border-[#b91c1c]/40 py-2 font-mono text-[12px] uppercase tracking-wide text-[#b91c1c] hover:bg-[#fdeaea]">
              Pause vault
            </button>
          </Card>

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">Vault</h2>
            <dl className="mt-3 space-y-2 font-mono text-[11px]">
              <div className="flex justify-between"><dt className="text-ink-subtle">Business</dt><dd className="text-ink">{BUSINESS.name}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-subtle">0xGov</dt><dd className="text-ink">{BUSINESS.gov}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-subtle">Vault</dt><dd className="text-ink">{BUSINESS.vault}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-subtle">Network</dt><dd className="text-ink">Base Sepolia · 84532</dd></div>
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
