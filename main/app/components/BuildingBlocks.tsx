"use client";

import { motion } from "motion/react";
import {
  GitBranch,
  LayoutGrid,
  ShieldCheck,
  Bot,
  CircleDollarSign,
  Repeat,
} from "lucide-react";
import { DataField } from "./dither/DataField";

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <span className="eyebrow flex items-center gap-2 text-ink">
      <span className="inline-block h-2.5 w-2.5 bg-indigo" /> {children}
    </span>
  );
}

function Panel({
  title,
  icon: Icon,
  items,
  className,
  delay,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  items: { icon: React.ComponentType<{ className?: string }>; label: string; tint: string }[];
  className: string;
  delay: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.5, delay, ease: [0.2, 0.8, 0.2, 1] }}
      className={`absolute w-56 overflow-hidden rounded-xl border border-white/10 bg-[#141414] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)] ${className}`}
    >
      <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5 text-white">
        <Icon className="h-4 w-4" />
        <span className="text-[13px] font-medium">{title}</span>
      </div>
      <div className="p-1.5">
        {items.map((it) => (
          <div
            key={it.label}
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-white/85 hover:bg-white/5"
          >
            <span
              className="grid h-5 w-5 place-items-center rounded"
              style={{ background: it.tint }}
            >
              <it.icon className="h-3 w-3 text-black/80" />
            </span>
            {it.label}
          </div>
        ))}
      </div>
    </motion.div>
  );
}

export function BuildingBlocks() {
  return (
    <section id="blocks" className="px-5 py-20 md:px-8 md:py-28">
      <div className="mx-auto grid max-w-7xl items-center gap-12 md:grid-cols-2 md:gap-16">
        {/* left: copy + step index */}
        <div>
          <Eyebrow>Composable by design.</Eyebrow>
          <div className="mt-8 flex gap-6">
            <div className="flex flex-col items-center pt-2" aria-hidden>
              <span className="font-mono text-[12px] text-indigo">01</span>
              <span className="my-2 h-20 w-px bg-hairline-strong" />
              <span className="h-1.5 w-1.5 rounded-full bg-hairline-strong" />
              <span className="mt-3 h-1.5 w-1.5 rounded-full bg-hairline-strong" />
            </div>
            <div>
              <h2 className="text-balance font-serif text-4xl leading-[1.08] tracking-[-0.02em] text-ink md:text-[3.25rem]">
                Begin with production-grade building blocks
              </h2>
              <p className="mt-6 max-w-md text-[15px] leading-relaxed text-ink-muted">
                Compose your treasury from a single policy toolkit — spend rules,
                approval tiers, AI operators and a risk agent. Wire them once and
                the chain enforces the rest.
              </p>
            </div>
          </div>
        </div>

        {/* right: data field + floating dark panels */}
        <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[#ededeb]">
          <DataField className="absolute inset-0" />
          <Panel
            title="Rules"
            icon={LayoutGrid}
            delay={0.05}
            className="left-4 top-10 md:left-6"
            items={[
              { icon: CircleDollarSign, label: "Spend caps", tint: "#a7f3d0" },
              { icon: ShieldCheck, label: "Approval tiers", tint: "#93d5fb" },
            ]}
          />
          <Panel
            title="Agents"
            icon={GitBranch}
            delay={0.18}
            className="right-4 top-28 md:right-6"
            items={[
              { icon: Bot, label: "Operators", tint: "#c4b5fd" },
              { icon: ShieldCheck, label: "Risk agent", tint: "#fca5a5" },
            ]}
          />
          <Panel
            title="Flows"
            icon={Repeat}
            delay={0.3}
            className="bottom-8 left-10 md:left-20"
            items={[
              { icon: Repeat, label: "Swaps · v4", tint: "#fde047" },
              { icon: CircleDollarSign, label: "Payouts", tint: "#fdba9a" },
            ]}
          />
        </div>
      </div>
    </section>
  );
}
