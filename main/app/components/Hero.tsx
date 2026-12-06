"use client";

import { HeroWaveform } from "./dither/HeroWaveform";
import { DashboardMock } from "./DashboardMock";
import { TextScrambleDecoder } from "@/components/ui/text-scramble-decoder";
import { CONFIGURE_HREF, CONTACT_HREF } from "../lib/site";

function NotchedButton({
  children,
  variant = "solid",
  href = "#",
}: {
  children: React.ReactNode;
  variant?: "solid" | "outline";
  href?: string;
}) {
  const clip = "polygon(0 0, 100% 0, 100% 72%, 86% 100%, 0 100%)";
  return (
    <a
      href={href}
      className={
        variant === "solid"
          ? "group relative inline-flex items-center justify-center bg-ink px-7 py-3 font-mono text-sm uppercase tracking-wide text-paper transition-transform duration-150 hover:-translate-y-0.5"
          : "group relative inline-flex items-center justify-center border border-ink bg-paper px-7 py-3 font-mono text-sm uppercase tracking-wide text-ink transition-transform duration-150 hover:-translate-y-0.5"
      }
      style={{ clipPath: clip }}
    >
      {children}
    </a>
  );
}

export function Hero() {
  return (
    <section id="hero" className="relative overflow-hidden pt-20 md:pt-28">
      {/* indigo waveform skyline behind, fading toward center */}
      <HeroWaveform className="pointer-events-none absolute inset-x-0 top-0 h-[640px]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[640px] bg-gradient-to-b from-paper/60 via-paper/10 to-paper" />

      <div className="relative mx-auto max-w-5xl px-5 text-center md:px-8">
        <h1 className="mx-auto max-w-4xl text-balance font-serif text-[2.6rem] leading-[1.04] tracking-[-0.02em] text-ink sm:text-6xl md:text-[4.5rem]">
          Run your Treasury
          <br />
          <span className="font-serif">at </span>
          <span className="font-mono font-bold tracking-tight">
            <TextScrambleDecoder text="Rule Speed" duration={1100} />
          </span>
        </h1>

        <p className="mx-auto mt-7 max-w-2xl text-pretty text-base leading-relaxed text-ink-muted md:text-lg">
          notSlack gives businesses the building blocks for programmatic
          finance — set your money rules once, onchain, and every payment, swap
          and approval runs automatically inside them, operated from Slack.
        </p>

        <div className="mt-9 flex items-center justify-center gap-3">
          <NotchedButton variant="solid" href={CONFIGURE_HREF}>Get started</NotchedButton>
          <NotchedButton variant="outline" href={CONTACT_HREF}>Talk to us</NotchedButton>
        </div>
      </div>

      {/* product window */}
      <div className="relative mx-auto mt-16 max-w-6xl px-5 md:px-8">
        <DashboardMock />
      </div>
    </section>
  );
}
