"use client";

import { motion } from "motion/react";

// Generic placeholder wordmarks — NOT real companies. Clearly set as plain text.
const MARKS = [
  "ACME",
  "NORTHWIND",
  "MERIDIAN",
  "BLUECRAFT",
  "VANTA CO.",
  "HELIOGEN",
  "OSTRA",
  "KODAMA",
];

function Corner({ className }: { className: string }) {
  return (
    <span aria-hidden className={`absolute text-indigo ${className}`}>
      +
    </span>
  );
}

export function TrustedBy() {
  return (
    <section id="trusted" className="relative px-5 py-16 md:px-8">
      <div className="mx-auto max-w-7xl">
        {/* animated dashed indigo top border */}
        <motion.div
          initial={{ scaleX: 0, opacity: 0 }}
          whileInView={{ scaleX: 1, opacity: 1 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}
          className="mb-10 h-px origin-left"
          style={{
            backgroundImage:
              "repeating-linear-gradient(to right, var(--indigo) 0 8px, transparent 8px 16px)",
          }}
        />

        <div className="relative border border-hairline">
          <Corner className="-left-2 -top-2.5 text-lg" />
          <Corner className="-right-2 -top-2.5 text-lg" />
          <Corner className="-bottom-3 -left-2 text-lg" />
          <Corner className="-bottom-3 -right-2 text-lg" />

          <div className="flex flex-wrap items-center gap-x-8 gap-y-6 px-6 py-7 md:gap-x-10">
            <span className="eyebrow shrink-0 text-ink-subtle">Trusted by</span>
            {MARKS.map((m) => (
              <span
                key={m}
                className="font-mono text-sm font-bold tracking-tight text-ink/55 transition-colors hover:text-ink"
              >
                {m}
              </span>
            ))}
            <span className="ml-auto flex items-center gap-1.5 font-mono text-[12px] uppercase tracking-wide text-ink-muted">
              <span className="text-indigo">◢</span> +10K others
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
