"use client";

import { Zap, Hourglass, Lock } from "lucide-react";
import type { ChangeBadge } from "../../lib/treasury-data";

/* -------------------------------------------------------------------------- */
/*  Change badges — three deliberately distinct designs (config doc §12).      */
/*    Instant   → green, filled, lightning. Reads as "safe, immediate".        */
/*    24h veto  → indigo, outlined, hourglass. Reads as "waits, watched".      */
/*    Cannot    → ink, muted/striped, padlock. Reads as "frozen".              */
/* -------------------------------------------------------------------------- */

export function Badge({ kind, className = "" }: { kind: ChangeBadge; className?: string }) {
  if (kind === "instant") {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full bg-[#15803d] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white ${className}`}>
        <Zap className="h-2.5 w-2.5" /> Instant
      </span>
    );
  }
  if (kind === "veto") {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full border border-indigo/50 bg-indigo/8 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo ${className}`}>
        <Hourglass className="h-2.5 w-2.5" /> 24h veto
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted ${className}`}
      style={{
        backgroundImage:
          "repeating-linear-gradient(45deg, #e2e1dd, #e2e1dd 3px, #efefec 3px, #efefec 6px)",
      }}
    >
      <Lock className="h-2.5 w-2.5" /> Locked
    </span>
  );
}

/* --------------------------------- Cards ---------------------------------- */

export function SectionCard({
  title,
  desc,
  children,
  className = "",
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-hairline bg-white ${className}`}>
      {(title || desc) && (
        <div className="border-b border-hairline px-5 py-4">
          <h2 className="text-[16px] font-semibold text-ink">{title}</h2>
          {desc && <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{desc}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

/* --------------------------------- Fields --------------------------------- */

export function FieldRow({
  label,
  hint,
  badge,
  children,
}: {
  label: string;
  hint?: string;
  badge?: ChangeBadge;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-b border-hairline/70 px-5 py-4 last:border-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 sm:max-w-[58%]">
        <span className="flex items-center gap-2">
          <span className="text-[13.5px] font-medium text-ink">{label}</span>
          {badge && <Badge kind={badge} />}
        </span>
        {hint && <p className="mt-0.5 text-[12px] leading-relaxed text-ink-muted">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function TextField({
  value,
  onChange,
  placeholder,
  mono,
  width = "w-56",
  disabled,
}: {
  value: string;
  onChange?: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  width?: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="text"
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => onChange?.(e.target.value)}
      className={`${width} rounded-lg border border-hairline bg-white px-3 py-1.5 text-[13px] text-ink outline-none transition-colors focus:border-indigo disabled:cursor-not-allowed disabled:bg-[#f7f6f4] disabled:text-ink-muted ${
        mono ? "font-mono text-[12px]" : ""
      }`}
    />
  );
}

export function NumberField({
  value,
  onChange,
  suffix,
  step = "any",
  min = 0,
  width = "w-32",
}: {
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  step?: string | number;
  min?: number;
  width?: string;
}) {
  return (
    <span className={`inline-flex items-center rounded-lg border border-hairline bg-white pr-2 transition-colors focus-within:border-indigo ${width}`}>
      <input
        type="number"
        value={value}
        step={step}
        min={min}
        onChange={(e) => onChange(Number(e.target.value))}
        className="tabular w-full rounded-lg bg-transparent px-3 py-1.5 text-right text-[13px] text-ink outline-none"
      />
      {suffix && <span className="shrink-0 font-mono text-[10px] uppercase text-ink-subtle">{suffix}</span>}
    </span>
  );
}

export function Toggle({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 rounded-full transition-colors ${on ? "bg-[#15803d]" : "bg-hairline-strong"}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
          on ? "translate-x-4" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

/** Soft, non-blocking validation note (config doc §4.2 soft warnings). */
export function SoftWarning({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 rounded-md bg-[#fdf1e3] px-2.5 py-1.5 text-[12px] leading-snug text-[#b45309]">
      {children}
    </p>
  );
}
