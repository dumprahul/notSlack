"use client";

import { Zap, Hourglass, Lock, Pencil, Check, X } from "lucide-react";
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
  // optional edit affordance (settings view)
  editable,
  editing,
  onEdit,
  onSave,
  onCancel,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
  className?: string;
  editable?: boolean;
  editing?: boolean;
  onEdit?: () => void;
  onSave?: () => void;
  onCancel?: () => void;
}) {
  return (
    <section className={`rounded-xl border bg-white ${editing ? "border-indigo/50 ring-1 ring-indigo/20" : "border-hairline"} ${className}`}>
      {(title || desc) && (
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-ink">{title}</h2>
            {desc && <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{desc}</p>}
          </div>
          {editable && (
            <div className="shrink-0">
              {editing ? (
                <div className="flex gap-1.5">
                  <button
                    onClick={onSave}
                    className="flex items-center gap-1 rounded-lg bg-ink px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wide text-paper hover:opacity-90"
                  >
                    <Check className="h-3 w-3" /> Save
                  </button>
                  <button
                    onClick={onCancel}
                    aria-label="Cancel editing"
                    className="grid h-[29px] w-[29px] place-items-center rounded-lg border border-hairline text-ink-muted hover:border-hairline-strong"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  onClick={onEdit}
                  className="flex items-center gap-1.5 rounded-lg border border-hairline px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wide text-ink-muted hover:border-indigo hover:text-indigo"
                >
                  <Pencil className="h-3 w-3" /> Edit
                </button>
              )}
            </div>
          )}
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
  disabled,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        on ? "bg-[#15803d]" : "bg-hairline-strong"
      } ${disabled ? "cursor-default opacity-70" : ""}`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
          on ? "translate-x-4" : "translate-x-0"
        }`}
      />
    </button>
  );
}

/** Read-only pill rendering of a boolean (settings view, not in edit mode). */
export function BoolPill({ on, onLabel = "On", offLabel = "Off" }: { on: boolean; onLabel?: string; offLabel?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
        on ? "bg-[#15803d]/10 text-[#15803d]" : "bg-black/[0.05] text-ink-muted"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-[#15803d]" : "bg-ink-subtle"}`} />
      {on ? onLabel : offLabel}
    </span>
  );
}

/** Read-only value display (settings view, not in edit mode). */
export function ReadValue({ children, mono }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <span className={`text-[13px] text-ink ${mono ? "font-mono text-[12px]" : ""}`}>{children}</span>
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
