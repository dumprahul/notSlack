"use client";

import { CONFIGURE_HREF, CONTACT_HREF } from "../lib/site";

import { SmoothAccordion } from "@/components/ui/smooth-accordion";
import { HeroWaveform } from "./dither/HeroWaveform";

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
          ? "inline-flex items-center justify-center bg-white px-6 py-2.5 font-mono text-[13px] uppercase tracking-wide text-black transition-transform duration-150 hover:-translate-y-0.5"
          : "inline-flex items-center justify-center border border-white/40 px-6 py-2.5 font-mono text-[13px] uppercase tracking-wide text-white transition-colors duration-150 hover:border-white"
      }
      style={{ clipPath: clip }}
    >
      {children}
    </a>
  );
}

const ITEMS = [
  {
    id: "oss",
    title: "Is notSlack really non-custodial?",
    content:
      "Yes. Your treasury is an onchain smart account — notSlack never holds your keys and can never move funds. Rules are enforced by the chain, not by our backend.",
  },
  {
    id: "start",
    title: "How long does it take to get started?",
    content:
      "Minutes. Wallets are created automatically with Privy, gas is handled by the platform, and your first rules can be set from Slack the same day.",
  },
  {
    id: "migrate",
    title: "Can staff request payments without touching a wallet?",
    content:
      "Yes. Staff request payments in USDC, USDT or ETH right from Slack. Managers approve small ones with one click; large payments clear after a 24-hour window unless vetoed.",
  },
  {
    id: "dev",
    title: "Do I need a developer to set the rules?",
    content:
      "No. Caps, budgets, approved suppliers, swap limits and approval tiers are configured through a policy toolkit — no Solidity required. Developers can extend it if they want to.",
  },
  {
    id: "agents",
    title: "What can the AI agents actually do?",
    content:
      "Agents act as finance operators: paying recurring supplier invoices, making small auto-payments and rebalancing tokens. They never hold keys and stay inside your onchain limits, while a Risk Agent watches every request and can veto or pause.",
  },
  {
    id: "swaps",
    title: "How do swaps stay safe?",
    content:
      "Swaps run through Uniswap v4 with an oracle-checked price floor. If the quote falls outside the floor, the swap simply doesn't execute.",
  },
  {
    id: "cost",
    title: "What does notSlack cost?",
    content:
      "You pay for what your treasury does. There's a free tier to try the full flow on testnet before any real money moves.",
  },
];

export function Faq() {
  return (
    <section id="faq" className="dark relative overflow-hidden bg-[#0a0a0a] py-24 md:py-32">
      <HeroWaveform className="pointer-events-none absolute right-0 top-0 h-full w-1/2 opacity-70" />
      <div className="relative mx-auto max-w-4xl px-5 md:px-8">
        <div className="mb-12 flex flex-wrap items-center gap-3">
          <NotchedButton variant="solid" href={CONFIGURE_HREF}>Get started</NotchedButton>
          <NotchedButton variant="outline" href={CONTACT_HREF}>Talk to us</NotchedButton>
        </div>
        <h2 className="mb-10 font-serif text-4xl tracking-[-0.02em] text-white md:text-5xl">
          Questions, answered.
        </h2>
        <SmoothAccordion items={ITEMS} defaultOpen={["oss"]} />
      </div>
    </section>
  );
}
