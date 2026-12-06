"use client";

import type { Dispatch, SetStateAction } from "react";
import { Fragment } from "react";
import {
  type BusinessConfig,
  type Token,
  type TokenPolicy,
  type PoolPair,
  TOKENS,
  TOKEN_META,
  POLICIES,
  POOLS,
} from "../../lib/treasury-data";
import { usePortal } from "../../lib/portal";
import {
  SectionCard,
  FieldRow,
  TextField,
  NumberField,
  Toggle,
  SoftWarning,
  Badge,
  BoolPill,
  ReadValue,
} from "./primitives";
import { AlertTriangle, Sparkles, Beaker, Plus, Trash2 } from "lucide-react";

type Setter = Dispatch<SetStateAction<BusinessConfig>>;

/** Controls the SectionCard's Edit/Save/Cancel header (settings view only). */
export type CardControls = {
  editable?: boolean;
  editing?: boolean;
  onEdit?: () => void;
  onSave?: () => void;
  onCancel?: () => void;
};

export type SectionProps = {
  config: BusinessConfig;
  setConfig: Setter;
  mode: "wizard" | "settings";
  /** In settings view a section is read-only until its Edit is pressed. */
  readOnly?: boolean;
  card?: CardControls;
  /** When set, this section has a queued veto-window change (new value shown). */
  pendingDiff?: string[];
};

/** Strip shown at the top of a veto section whose change is awaiting the window. */
export function PendingStrip({ diff }: { diff?: string[] }) {
  if (!diff || diff.length === 0) return null;
  return (
    <div className="flex items-center gap-2 border-b border-indigo/30 bg-indigo/[0.05] px-5 py-2 text-[12px] text-indigo">
      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-indigo" />
      New value shown · awaiting 24h veto window ({diff.length} change{diff.length > 1 ? "s" : ""})
    </div>
  );
}

const SECONDS = { "24 hours": 86_400, "48 hours": 172_800, "7 days": 604_800, "30 days": 2_592_000, "90 days": 7_776_000 };
const labelForSeconds = (s: number) => Object.entries(SECONDS).find(([, v]) => v === s)?.[0] ?? `${Math.round(s / 86_400)} days`;

/* ------------------------------ §3 Business ------------------------------- */

const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** Team member (by email) or a pasted 0x address. */
function RecoveryPicker({ config, onChange }: { config: BusinessConfig; onChange: (v: string) => void }) {
  const people = config.roles.filter((m) => m.email);
  const custom = config.recovery !== "" && !people.some((m) => m.email === config.recovery);
  const field = "w-56 rounded-lg border border-hairline bg-white px-3 py-1.5 text-[13px] text-ink outline-none focus:border-indigo";
  return (
    <span className="flex flex-col items-end gap-1.5">
      <select value={custom ? "__addr" : config.recovery} onChange={(e) => onChange(e.target.value === "__addr" ? "0x" : e.target.value)} className={field}>
        <option value="">First guardian</option>
        {people.map((m) => (
          <option key={m.email} value={m.email}>{m.name} · {m.email}</option>
        ))}
        <option value="__addr">Another wallet address…</option>
      </select>
      {custom && (
        <input
          value={config.recovery}
          onChange={(e) => onChange(e.target.value.trim())}
          placeholder="0x…"
          className={`${field} font-mono ${config.recovery && !ADDR.test(config.recovery) ? "border-[#b91c1c]" : ""}`}
        />
      )}
    </span>
  );
}

/** The shared notSlack relayer, or a dedicated broadcaster wallet made for this business. */
function BroadcasterPicker({ value, readOnly, onChange }: { value: "notslack" | "dedicated"; readOnly: boolean; onChange: (v: "notslack" | "dedicated") => void }) {
  const { relayer, business } = usePortal();
  if (readOnly)
    return <ReadValue mono>{business?.broadcaster ?? (value === "dedicated" ? "Dedicated (created at setup)" : relayer ?? "notSlack relayer")}</ReadValue>;
  return (
    <span className="flex w-72 flex-col gap-1.5">
      {(
        [
          ["notslack", "notSlack relayer (shared)", relayer ? `${relayer.slice(0, 10)}…${relayer.slice(-6)}` : "run by notSlack"],
          ["dedicated", "Dedicated for this business", "A new wallet, its own address, used only by you. Kept topped up on testnet."],
        ] as const
      ).map(([k, label, sub]) => (
        <label key={k} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${value === k ? "border-indigo bg-indigo/[0.04]" : "border-hairline"}`}>
          <input type="radio" name="broadcaster" checked={value === k} onChange={() => onChange(k)} className="mt-0.5 accent-[#4f46ff]" />
          <span className="flex flex-col leading-tight">
            <span className="text-[13px] text-ink">{label}</span>
            <span className="font-mono text-[10.5px] text-ink-subtle">{sub}</span>
          </span>
        </label>
      ))}
    </span>
  );
}

/** Guardians come from the team: people with GUARDIAN plus the Risk watchdog agent(s). */
export const guardiansOf = (c: BusinessConfig) => [
  ...c.roles.filter((m) => m.roles.includes("GUARDIAN")).map((m) => m.name),
  ...c.agents.filter((a) => a.type === "watchdog").map((a) => a.name),
];

export function BasicsSection({ config, setConfig, mode, readOnly, card }: SectionProps) {
  const set = <K extends keyof BusinessConfig>(k: K, v: BusinessConfig[K]) =>
    setConfig((c) => ({ ...c, [k]: v }));
  const ro = !!readOnly;

  return (
    <SectionCard
      title="Business basics"
      desc="Who runs the vault and how long big changes wait. These go into the Bloxchain account at creation."
      {...card}
    >
      <FieldRow label="Business name" badge={mode === "settings" ? "instant" : undefined}>
        {ro ? <ReadValue>{config.name}</ReadValue> : <TextField value={config.name} onChange={(v) => set("name", v)} />}
      </FieldRow>

      <FieldRow
        label="Business ID (slug)"
        hint="Used in links and records. Lowercase a–z, 0–9, hyphen. Max 32 bytes."
        badge={mode === "settings" ? "locked" : undefined}
      >
        {/* slug is Locked — never editable after launch */}
        {ro || mode === "settings" ? (
          <ReadValue mono>{config.slug}</ReadValue>
        ) : (
          <TextField
            value={config.slug}
            mono
            onChange={(v) => set("slug", v.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32))}
          />
        )}
      </FieldRow>

      <FieldRow label="Network" badge={mode === "settings" ? "locked" : undefined}>
        <span className="rounded-lg border border-hairline bg-[#f7f6f4] px-3 py-1.5 font-mono text-[12px] text-ink-muted">
          Base Sepolia · 84532
        </span>
      </FieldRow>

      <FieldRow
        label="Recovery"
        hint="Can take over ownership if you lose access, after the veto window. A team member or any wallet address (e.g. a cold wallet). Not your own wallet, not the broadcaster."
        badge={mode === "settings" ? "locked" : undefined}
      >
        {ro || mode === "settings" ? (
          <ReadValue mono={/^0x/.test(config.recovery)}>{config.recovery || "First guardian"}</ReadValue>
        ) : (
          <RecoveryPicker config={config} onChange={(v) => set("recovery", v)} />
        )}
      </FieldRow>

      <FieldRow
        label="Broadcaster"
        hint="The only address allowed to submit your signed actions to the chain (it pays the gas; it can't approve anything). Set once when the account is created."
        badge={mode === "settings" ? "veto" : undefined}
      >
        <BroadcasterPicker value={config.broadcaster ?? "notslack"} readOnly={ro || mode === "settings"} onChange={(v) => set("broadcaster", v)} />
      </FieldRow>

      <FieldRow
        label="Admin"
        hint="Proposes rule changes and releases big payments: the owner's Privy wallet."
        badge={mode === "settings" ? "locked" : undefined}
      >
        <ReadValue>{config.admin || "You (owner)"}</ReadValue>
      </FieldRow>

      <FieldRow
        label="Veto window (time lock)"
        hint="How long big payments and rule changes wait so anyone can stop them. Min 24h, max 90 days."
        badge={mode === "settings" ? "veto" : undefined}
      >
        {ro ? (
          <ReadValue>{labelForSeconds(config.timeLockSec)}</ReadValue>
        ) : (
          <select
            value={config.timeLockSec}
            onChange={(e) => set("timeLockSec", Number(e.target.value))}
            className="rounded-lg border border-hairline bg-white px-3 py-1.5 text-[13px] text-ink outline-none focus:border-indigo"
          >
            {Object.entries(SECONDS).map(([label, sec]) => (
              <option key={sec} value={sec}>{label}</option>
            ))}
          </select>
        )}
      </FieldRow>

      <FieldRow
        label="Guardians (can pause)"
        hint="Can freeze all payments instantly in an emergency. Unfreezing takes the veto window. Max 3."
        badge={mode === "settings" ? "instant" : undefined}
      >
        <span className="flex flex-wrap justify-end gap-1.5">
          {guardiansOf(config).map((g) => (
            <span key={g} className="rounded-md bg-[#b91c1c]/10 px-2 py-1 text-[11px] font-medium text-[#b91c1c]">
              {g}
            </span>
          ))}
          <span className="rounded-md border border-dashed border-hairline-strong px-2 py-1 text-[11px] text-ink-subtle">
            {guardiansOf(config).length} / 3
          </span>
        </span>
      </FieldRow>
    </SectionCard>
  );
}

/* ----------------------------- §4 Tokens ---------------------------------- */

const LIMIT_GROUPS: { title: string; rows: { key: keyof TokenPolicy; label: string; hint?: string }[] }[] = [
  {
    title: "Payments",
    rows: [
      { key: "fastCap", label: "One-click payment limit", hint: "Above this → veto window + owner." },
      { key: "dailyLimit", label: "Daily payment budget", hint: "All payments, per token. Resets 24h UTC." },
    ],
  },
  {
    title: "Agent payments",
    rows: [
      { key: "agentCap", label: "Agent request limit", hint: "Human approves." },
      { key: "agentDailyLimit", label: "Agent request daily budget" },
      { key: "autoCap", label: "Agent auto-pay limit", hint: "No human. Suppliers only." },
      { key: "autoDailyLimit", label: "Agent auto-pay daily budget" },
    ],
  },
  {
    title: "Swaps",
    rows: [
      { key: "swapCap", label: "Staff swap limit (input)" },
      { key: "dailySwapLimit", label: "Staff swap daily budget" },
      { key: "agentSwapCap", label: "Agent swap limit (input)" },
      { key: "agentDailySwapLimit", label: "Agent swap daily budget" },
    ],
  },
];

export function TokensSection({ config, setConfig, mode, readOnly, card, pendingDiff }: SectionProps) {
  const ro = !!readOnly;
  const setTok = (t: Token, patch: Partial<TokenPolicy>) =>
    setConfig((c) => ({ ...c, tokens: { ...c.tokens, [t]: { ...c.tokens[t], ...patch } } }));

  const useDefaults = () => setConfig((c) => ({ ...c, tokens: structuredClone(POLICIES) }));
  const testnetScale = () =>
    setConfig((c) => {
      const scaled = structuredClone(POLICIES);
      (Object.keys(scaled) as Token[]).forEach((t) => {
        (Object.keys(scaled[t]) as (keyof TokenPolicy)[]).forEach((k) => {
          if (typeof scaled[t][k] === "number") (scaled[t][k] as number) = +((scaled[t][k] as number) * 0.01).toFixed(6);
        });
      });
      return { ...c, tokens: scaled };
    });

  // soft warnings (§4.2): per-item cap above its daily budget, or agent cap above one-click.
  const warn = (t: Token) => {
    const p = config.tokens[t];
    const w: string[] = [];
    if (p.fastCap > p.dailyLimit) w.push("One-click limit is above the daily budget.");
    if (p.agentCap > p.fastCap) w.push("Agent request limit is above the one-click limit.");
    if (p.autoCap > p.autoDailyLimit) w.push("Auto-pay limit is above its daily budget.");
    return w;
  };

  const dp = (t: Token) => Math.min(TOKEN_META[t].decimals, 6);
  const { balances } = usePortal();
  const spentToday = (t: Token) => balances.find((b) => b.token === t)?.spentToday ?? 0;

  return (
    <SectionCard
      title="Tokens and limits"
      desc="Per-token caps enforced by the BusinessTreasury contract. Amounts are whole tokens."
      {...card}
    >
      <PendingStrip diff={pendingDiff} />
      {!ro && (
        <div className="flex flex-wrap items-center gap-2 border-b border-hairline px-5 py-3">
          <button onClick={useDefaults} className="flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-1.5 text-[12px] text-ink hover:border-indigo">
            <Sparkles className="h-3.5 w-3.5 text-indigo" /> Use defaults
          </button>
          <button onClick={testnetScale} className="flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-1.5 text-[12px] text-ink hover:border-indigo">
            <Beaker className="h-3.5 w-3.5 text-indigo" /> Testnet scale (×0.01)
          </button>
          {mode === "settings" && <Badge kind="veto" className="ml-auto" />}
        </div>
      )}

      {/* enabled toggles */}
      <div className="grid grid-cols-3 gap-px border-b border-hairline bg-hairline">
        {TOKENS.map((t) => (
          <div key={t} className="flex items-center justify-between bg-white px-4 py-3">
            <span className="flex flex-col leading-tight">
              <span className="font-mono text-[13px] font-semibold text-ink">{t}</span>
              <span className="font-mono text-[10px] text-ink-subtle">{config.tokens[t].enabled ? "Enabled" : "Off"}</span>
            </span>
            {ro ? (
              <BoolPill on={config.tokens[t].enabled} />
            ) : (
              <Toggle on={config.tokens[t].enabled} onChange={(v) => setTok(t, { enabled: v })} label={`Enable ${t}`} />
            )}
          </div>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead>
            <tr className="border-b border-hairline text-ink-subtle">
              <th className="px-5 py-2.5 text-left font-mono text-[11px] font-normal uppercase tracking-wide">Limit</th>
              {TOKENS.map((t) => (
                <th key={t} className="px-3 py-2.5 text-right font-mono text-[11px] font-normal uppercase tracking-wide">{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LIMIT_GROUPS.map((g) => (
              <Fragment key={g.title}>
                <tr className="bg-[#f7f6f4]">
                  <td colSpan={4} className="px-5 py-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-subtle">{g.title}</td>
                </tr>
                {g.rows.map((row) => (
                  <tr key={row.key} className="border-b border-hairline/60 last:border-0 hover:bg-black/[0.015]">
                    <td className="px-5 py-2">
                      <span className="text-ink-muted">{row.label}</span>
                      {row.hint && <span className="block text-[11px] text-ink-subtle">{row.hint}</span>}
                    </td>
                    {TOKENS.map((t) => (
                      <td key={t} className="px-3 py-2 text-right">
                        {ro ? (
                          <span className="tabular text-[13px] font-medium text-ink">
                            {(config.tokens[t][row.key] as number).toLocaleString()}
                          </span>
                        ) : (
                          <NumberField
                            value={config.tokens[t][row.key] as number}
                            onChange={(v) => setTok(t, { [row.key]: v } as Partial<TokenPolicy>)}
                            step={dp(t) === 6 ? 1 : 0.01}
                            width="w-24"
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* spent-today (settings only) + soft warnings */}
      <div className="space-y-2 px-5 py-4">
        {mode === "settings" && (
          <div className="grid gap-2 sm:grid-cols-3">
            {TOKENS.map((t) => {
              const used = spentToday(t);
              const budget = config.tokens[t].dailyLimit;
              const pct = budget ? Math.min(100, (used / budget) * 100) : 0;
              return (
                <div key={t} className="rounded-lg border border-hairline bg-[#faf9f8] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wide text-ink-subtle">Spent today · {t}</p>
                  <p className="tabular mt-1 text-[13px] text-ink">
                    {used.toLocaleString()} <span className="text-ink-subtle">/ {budget.toLocaleString()}</span>
                  </p>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-hairline">
                    <div className="h-full rounded-full bg-indigo" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {TOKENS.flatMap((t) => warn(t).map((w) => (
          <SoftWarning key={`${t}-${w}`}>
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span><span className="font-mono text-[11px] font-semibold">{t}</span> — {w}</span>
          </SoftWarning>
        )))}
      </div>
    </SectionCard>
  );
}

/* --------------------------- §5 Suppliers --------------------------------- */

export function SuppliersSection({ config, setConfig, mode, readOnly, card, pendingDiff }: SectionProps) {
  const ro = !!readOnly;
  const setSupplier = (i: number, patch: Partial<(typeof config.suppliers)[number]>) =>
    setConfig((c) => {
      const next = [...c.suppliers];
      next[i] = { ...next[i], ...patch };
      return { ...c, suppliers: next };
    });

  return (
    <SectionCard
      title="Suppliers and auto-pay"
      desc="Money can only go to approved suppliers. Staff and agents pick them by name, never by address."
      {...card}
    >
      <PendingStrip diff={pendingDiff} />
      <FieldRow
        label="Agent auto-pay (whole business)"
        hint="Master switch. Off blocks every agent auto-payment."
        badge={mode === "settings" ? "veto" : undefined}
      >
        {ro ? (
          <BoolPill on={config.autoPayEnabled} />
        ) : (
          <Toggle on={config.autoPayEnabled} onChange={(v) => setConfig((c) => ({ ...c, autoPayEnabled: v }))} label="Agent auto-pay" />
        )}
      </FieldRow>

      <div className="divide-y divide-hairline/70">
        {config.suppliers.map((s, i) => (
          <div key={i} className="px-5 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col leading-tight">
                {mode === "wizard" && !ro ? (
                  <span className="flex flex-col gap-1.5 sm:flex-row">
                    <TextField value={s.name} placeholder="Name" width="w-36" onChange={(v) => setSupplier(i, { name: v })} />
                    <TextField value={s.address} placeholder="0x… address" mono width="w-80" onChange={(v) => setSupplier(i, { address: v.trim() })} />
                  </span>
                ) : (
                  <>
                    <span className="text-[13.5px] font-medium text-ink">{s.name}</span>
                    <span className="font-mono text-[11px] text-ink-subtle" title="Verify with supplier before sending">{s.address}</span>
                  </>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[10px] uppercase text-ink-subtle">Auto-pay</span>
                {ro ? (
                  <BoolPill on={s.autoPay} />
                ) : (
                  <Toggle on={s.autoPay} onChange={(v) => setSupplier(i, { autoPay: v, token: s.token ?? "USDC" })} label={`Auto-pay ${s.name}`} />
                )}
                {mode === "wizard" && !ro && (
                  <button aria-label={`Remove ${s.name}`} onClick={() => setConfig((c) => ({ ...c, suppliers: c.suppliers.filter((_, j) => j !== i) }))} className="grid h-7 w-7 place-items-center rounded-md text-ink-subtle hover:bg-black/5 hover:text-[#b91c1c]">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            </div>
            {s.autoPay && (
              <div className="mt-2 flex items-center gap-2 pl-1">
                <span className="font-mono text-[11px] text-ink-subtle">Monthly cap</span>
                {ro ? (
                  <span className="tabular text-[12px] font-medium text-ink">
                    {(s.monthlyCap ?? 0).toLocaleString()} <span className="font-mono text-[10px] text-ink-subtle">{s.token ?? "USDC"}</span>
                  </span>
                ) : (
                  <NumberField
                    value={s.monthlyCap ?? 0}
                    onChange={(v) => setSupplier(i, { monthlyCap: v })}
                    suffix={s.token ?? "USDC"}
                    step={1}
                    width="w-36"
                  />
                )}
                {mode === "wizard" && !ro && (
                  <select value={s.token ?? "USDC"} onChange={(e) => setSupplier(i, { token: e.target.value as Token })} className="rounded-lg border border-hairline bg-white px-2 py-1 text-[12px]">
                    {TOKENS.map((t) => <option key={t}>{t}</option>)}
                  </select>
                )}
                <span className="font-mono text-[11px] text-ink-subtle">· 30-day period · 0 = not eligible</span>
              </div>
            )}
          </div>
        ))}
      </div>

      {mode === "wizard" && !ro && (
        <button
          onClick={() => setConfig((c) => ({ ...c, suppliers: [...c.suppliers, { name: "", address: "", autoPay: false }] }))}
          className="flex w-full items-center gap-1.5 border-t border-hairline px-5 py-3 text-[13px] text-indigo hover:bg-black/[0.02]"
        >
          <Plus className="h-3.5 w-3.5" /> Add supplier
        </button>
      )}
      {mode === "wizard" && config.suppliers.length === 0 && (
        <p className="px-5 pb-3 text-[12px] text-ink-muted">Add at least the suppliers you pay first. More can be added later (with the veto window).</p>
      )}
      <p className="flex items-start gap-1.5 border-t border-hairline px-5 py-3 text-[12px] leading-snug text-ink-muted">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#b45309]" />
        New suppliers and address changes wait the veto window — an address change on an existing supplier is the classic fraud pattern.
      </p>
    </SectionCard>
  );
}

/* ------------------------------ §6 Swaps ---------------------------------- */

export function SwapsSection({ config, setConfig, mode, readOnly, card, pendingDiff }: SectionProps) {
  const ro = !!readOnly;
  const setPool = (pair: PoolPair, patch: Partial<{ staff: boolean; agent: boolean }>) =>
    setConfig((c) => ({ ...c, pools: { ...c.pools, [pair]: { ...c.pools[pair], ...patch } } }));

  return (
    <SectionCard
      title="Swaps"
      desc="Only the three guarded notSlack pools. Output always stays in the vault."
      {...card}
    >
      <PendingStrip diff={pendingDiff} />
      <div className="overflow-x-auto border-b border-hairline">
        <table className="w-full min-w-[480px] text-[13px]">
          <thead>
            <tr className="border-b border-hairline text-ink-subtle">
              {["Pool", "Fee", "Staff", "Agent"].map((h) => (
                <th key={h} className="px-5 py-2.5 text-left font-mono text-[11px] font-normal uppercase tracking-wide">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {POOLS.map((p) => (
              <tr key={p.pair} className="border-b border-hairline/60 last:border-0">
                <td className="px-5 py-2.5">
                  <span className="font-medium text-ink">{p.pair}</span>
                  <span className="block text-[11px] text-ink-subtle">{p.note}</span>
                </td>
                <td className="px-5 py-2.5 font-mono text-[12px] text-ink-muted">{p.fee}</td>
                <td className="px-5 py-2.5">
                  {ro ? <BoolPill on={config.pools[p.pair].staff} /> : <Toggle on={config.pools[p.pair].staff} onChange={(v) => setPool(p.pair, { staff: v })} label={`Staff ${p.pair}`} />}
                </td>
                <td className="px-5 py-2.5">
                  {ro ? <BoolPill on={config.pools[p.pair].agent} /> : <Toggle on={config.pools[p.pair].agent} onChange={(v) => setPool(p.pair, { agent: v })} label={`Agent ${p.pair}`} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <FieldRow
        label="Max slippage vs oracle"
        hint="Stored as basis points. 0–10% (max 1,000 bps)."
        badge={mode === "settings" ? "veto" : undefined}
      >
        {ro ? (
          <ReadValue>{+(config.maxSlippageBps / 100).toFixed(2)}% <span className="text-ink-subtle">({config.maxSlippageBps} bps)</span></ReadValue>
        ) : (
          <NumberField
            value={+(config.maxSlippageBps / 100).toFixed(2)}
            onChange={(v) => setConfig((c) => ({ ...c, maxSlippageBps: Math.round(Math.min(10, Math.max(0, v)) * 100) }))}
            suffix="%"
            step={0.05}
            width="w-28"
          />
        )}
      </FieldRow>

      <FieldRow label="Agent swaps per day" hint="Counts all tokens together. 0–255." badge={mode === "settings" ? "veto" : undefined}>
        {ro ? (
          <ReadValue>{config.maxAgentSwapsPerDay}</ReadValue>
        ) : (
          <NumberField
            value={config.maxAgentSwapsPerDay}
            onChange={(v) => setConfig((c) => ({ ...c, maxAgentSwapsPerDay: Math.round(Math.min(255, Math.max(0, v))) }))}
            step={1}
            width="w-24"
          />
        )}
      </FieldRow>
    </SectionCard>
  );
}
