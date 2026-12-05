"use client";

import { motion } from "motion/react";
import { Monolith } from "./dither/Monolith";

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <span className="eyebrow flex items-center gap-2 text-ink">
      <span className="inline-block h-2.5 w-2.5 bg-indigo" /> {children}
    </span>
  );
}

const POINTS = [
  {
    title: "The Manual Burden",
    body: "Someone pings finance, someone screenshots a wallet, someone approves in a DM. It works until it doesn't — and it doesn't scale.",
  },
  {
    title: "The Blind Spot",
    body: "Spreadsheets lag the chain. By the time a cap is breached or a supplier is wrong, the money has already left.",
  },
];

export function Problem() {
  return (
    <section id="problem" className="px-5 py-20 md:px-8 md:py-28">
      <div className="mx-auto grid max-w-7xl items-center gap-12 md:grid-cols-2 md:gap-16">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}
          className="relative aspect-square w-full overflow-hidden bg-black"
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 92%, 94% 100%, 0 100%)" }}
        >
          <Monolith className="h-full w-full" />
        </motion.div>

        <div>
          <Eyebrow>The Problem.</Eyebrow>
          <h2 className="mt-6 text-balance font-serif text-4xl leading-[1.08] tracking-[-0.02em] text-ink md:text-5xl">
            Manual treasury ops give you control,{" "}
            <span className="font-mono font-bold tracking-tight">
              but one slip and the money&apos;s gone
            </span>
          </h2>

          <div className="mt-10 space-y-8">
            {POINTS.map((p) => (
              <div key={p.title} className="border-t border-hairline pt-5">
                <h3 className="text-[15px] font-semibold text-ink">{p.title}</h3>
                <p className="mt-2 max-w-md text-[15px] leading-relaxed text-ink-muted">
                  {p.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
