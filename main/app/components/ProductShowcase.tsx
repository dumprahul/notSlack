"use client";

import { motion } from "motion/react";
import { LayoutGrid, Radio, Zap } from "lucide-react";
import { KanbanMock } from "./mocks/KanbanMock";
import { TableMock } from "./mocks/TableMock";
import { CommandMock } from "./mocks/CommandMock";

const CARDS = [
  {
    mock: KanbanMock,
    icon: LayoutGrid,
    title: "Familiar, modern interface",
    body: "notSlack makes it simple. Clean, intuitive, and built to feel like the tools your team already lives in.",
  },
  {
    mock: TableMock,
    icon: Radio,
    title: "Live data and AI built-in",
    body: "Everything updates in real time against the chain, with an AI operator always ready to move faster.",
  },
  {
    mock: CommandMock,
    icon: Zap,
    title: "Fast path to action",
    body: "Smart patterns, shortcuts and layouts make everyday treasury tasks faster and easier to execute.",
  },
];

export function ProductShowcase() {
  return (
    <section id="product" className="px-5 py-20 md:px-8 md:py-28">
      <div className="mx-auto max-w-7xl">
        <p className="eyebrow mb-5 flex items-center justify-center gap-2 text-ink-muted">
          <span className="inline-block h-2.5 w-2.5 bg-indigo" /> Skip the clunky ops.
        </p>
        <h2 className="mx-auto max-w-3xl text-balance text-center font-serif text-4xl leading-[1.1] tracking-[-0.02em] text-ink md:text-[3.5rem]">
          Make your finance team happy{" "}
          <span className="font-mono font-bold tracking-tight">
            with ops they&apos;ll actually use
          </span>
        </h2>

        <div className="mt-14 grid gap-5 md:grid-cols-3">
          {CARDS.map((card, i) => (
            <motion.article
              key={card.title}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.55, delay: i * 0.1, ease: [0.2, 0.8, 0.2, 1] }}
              className="overflow-hidden rounded-xl border border-hairline bg-[#f6f5f4] p-2"
            >
              <div className="h-[300px] overflow-hidden rounded-lg">
                <card.mock />
              </div>
              <div className="p-4">
                <h3 className="flex items-center gap-2 text-[17px] font-semibold text-ink">
                  <card.icon className="h-4 w-4 text-indigo" />
                  {card.title}
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-ink-muted">
                  {card.body}
                </p>
              </div>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}
