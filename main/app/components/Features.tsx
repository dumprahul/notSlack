"use client";

import { motion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { Glyph } from "./dither/Glyph";

type Card = {
  glyph: "diamond" | "bolt" | "lock";
  title: string;
  body: string;
  role: string;
  org: string;
};

const CARDS: Card[] = [
  {
    glyph: "diamond",
    title: "Rules as code",
    body: "Caps per token, daily budgets, approved suppliers, swap limits and approval tiers — set once and compiled onchain. Nothing moves outside them.",
    role: "Head of Finance",
    org: "Meridian Labs",
  },
  {
    glyph: "bolt",
    title: "AI finance operators",
    body: "Agents pay recurring invoices, make small auto-payments and rebalance tokens. They never hold keys and stay inside the limits you programmed.",
    role: "Founder",
    org: "Bluecraft",
  },
  {
    glyph: "lock",
    title: "Onchain enforcement",
    body: "Bloxchain enforces who, what and when; the treasury vault enforces how much and to whom. Every action is recorded onchain — not in a spreadsheet.",
    role: "Ops Lead",
    org: "Northwind Co.",
  },
];

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <span className="eyebrow flex items-center gap-2 text-ink">
      <span className="inline-block h-2.5 w-2.5 bg-indigo" /> {children}
    </span>
  );
}

export function Features() {
  return (
    <section id="features" className="px-5 py-20 md:px-8 md:py-28">
      <div className="mx-auto max-w-7xl">
        <Eyebrow>Stop settling for trade-offs.</Eyebrow>
        <h2 className="mt-6 max-w-3xl text-balance font-serif text-4xl leading-[1.08] tracking-[-0.02em] text-ink md:text-[3.25rem]">
          Set the rules once,{" "}
          <span className="font-mono font-bold tracking-tight">
            and let the treasury run itself
          </span>
        </h2>
        <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-ink-muted">
          Program your money once with a single policy toolkit. Who can spend,
          how much, to whom and when.
        </p>

        <div className="mt-14 grid gap-5 md:grid-cols-3">
          {CARDS.map((card, i) => (
            <motion.article
              key={card.title}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.55, delay: i * 0.1, ease: [0.2, 0.8, 0.2, 1] }}
              className="group flex flex-col border border-hairline bg-white p-6"
              style={{ clipPath: "polygon(0 0, 92% 0, 100% 9%, 100% 100%, 0 100%)" }}
            >
              <h3 className="text-lg font-semibold text-ink">{card.title}</h3>
              <div
                className="mt-2 border-t border-dashed border-hairline-strong"
                aria-hidden
              />
              <div className="my-6 flex h-40 items-center justify-center">
                <Glyph kind={card.glyph} className="h-40 w-40" />
              </div>
              <div
                className="mb-5 border-t border-dashed border-hairline-strong"
                aria-hidden
              />
              <p className="text-[14px] leading-relaxed text-ink-muted">
                {card.body}
              </p>
              <div className="mt-6 flex items-end justify-between">
                <span className="font-mono text-[11px] uppercase tracking-wide text-ink-subtle">
                  {card.role} <span className="text-hairline-strong">|</span>{" "}
                  {card.org}
                </span>
                <span
                  className="grid h-9 w-9 place-items-center border border-hairline text-ink transition-colors group-hover:border-indigo group-hover:text-indigo"
                  style={{ clipPath: "polygon(0 0, 100% 0, 100% 72%, 76% 100%, 0 100%)" }}
                >
                  <ArrowRight className="h-4 w-4" />
                </span>
              </div>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}
