"use client";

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
          ? "inline-flex items-center justify-center bg-ink px-7 py-3 font-mono text-sm uppercase tracking-wide text-paper transition-transform duration-150 hover:-translate-y-0.5"
          : "inline-flex items-center justify-center border border-ink px-7 py-3 font-mono text-sm uppercase tracking-wide text-ink transition-transform duration-150 hover:-translate-y-0.5"
      }
      style={{ clipPath: clip }}
    >
      {children}
    </a>
  );
}

export function FooterCta() {
  return (
    <section className="border-t border-hairline px-5 py-24 text-center md:px-8 md:py-32">
      <h2 className="mx-auto max-w-3xl text-balance font-serif text-4xl leading-[1.08] tracking-[-0.02em] text-ink md:text-6xl">
        Give your treasury{" "}
        <span className="font-mono font-bold tracking-tight">rules it can&apos;t break</span>
      </h2>
      <p className="mx-auto mt-6 max-w-xl text-[15px] leading-relaxed text-ink-muted">
        Set the policy once. Let every payment, swap and approval run inside it —
        from Slack, onchain, by default.
      </p>
      <div className="mt-9 flex items-center justify-center gap-3">
        <NotchedButton variant="solid" href={CONFIGURE_HREF}>Get started</NotchedButton>
        <NotchedButton variant="outline" href={CONTACT_HREF}>Talk to us</NotchedButton>
      </div>
    </section>
  );
}
