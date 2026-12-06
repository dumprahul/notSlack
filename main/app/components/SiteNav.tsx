"use client";

import { useEffect, useState } from "react";
import { CONFIGURE_HREF, GITHUB_URL, X_URL } from "../lib/site";

const LINKS = [
  { label: "Product", href: "#product" },
  { label: "Resources", href: "#features", caret: true },
  { label: "Customers", href: "#trusted" },
  { label: "Pricing", href: "#faq" },
];

/** notSlack wordmark — a square ink mark with a cut corner + set wordmark. */
function Wordmark() {
  return (
    <a href="#hero" className="flex items-center gap-2.5" aria-label="notSlack home">
      <span
        className="grid h-8 w-8 place-items-center bg-ink text-paper"
        style={{ clipPath: "polygon(0 0, 100% 0, 100% 72%, 72% 100%, 0 100%)" }}
      >
        <span className="font-mono text-[15px] font-bold leading-none">nS</span>
      </span>
      <span className="font-mono text-[15px] font-bold tracking-tight text-ink">
        notSlack
      </span>
    </a>
  );
}

function ExternalLink({ label, href }: { label: string; href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="hidden items-center gap-1.5 font-mono text-[13px] text-ink transition-colors hover:text-indigo lg:inline-flex"
    >
      <span>{label}</span>
      <span className="text-indigo">↗</span>
    </a>
  );
}

export function SiteNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      {/* black top band, as in the reference */}
      <div className="h-2 w-full bg-black" />
      <header
        className={`sticky top-0 z-50 w-full border-b transition-colors duration-200 ${
          scrolled
            ? "border-hairline bg-paper/85 backdrop-blur-md"
            : "border-transparent bg-paper"
        }`}
      >
        <nav className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 md:px-8">
          <Wordmark />

          <div className="hidden items-center gap-6 md:flex">
            {LINKS.map((l, i) => (
              <span key={l.label} className="flex items-center gap-6">
                <a
                  href={l.href}
                  className="font-mono text-[13px] uppercase tracking-wide text-ink transition-colors hover:text-indigo"
                >
                  {l.label}
                  {l.caret && <span className="ml-1 text-ink-subtle">⌄</span>}
                </a>
                {i < LINKS.length - 1 && (
                  <span className="h-3 w-px bg-hairline-strong" aria-hidden />
                )}
              </span>
            ))}
          </div>

          <div className="hidden items-center gap-5 lg:flex">
            <ExternalLink label="GitHub" href={GITHUB_URL} />
            <span className="h-3 w-px bg-hairline-strong" aria-hidden />
            <ExternalLink label="X" href={X_URL} />
          </div>

          <div className="flex items-center gap-2">
            <a
              href="#"
              className="hidden border border-ink px-3.5 py-1.5 font-mono text-[12px] uppercase tracking-wide text-ink transition-colors hover:bg-ink hover:text-paper sm:inline-block"
              style={{ clipPath: "polygon(0 0, 100% 0, 100% 68%, 82% 100%, 0 100%)" }}
            >
              Log in
            </a>
            <a
              href={CONFIGURE_HREF}
              className="bg-ink px-3.5 py-1.5 font-mono text-[12px] uppercase tracking-wide text-paper transition-opacity hover:opacity-85"
              style={{ clipPath: "polygon(0 0, 100% 0, 100% 68%, 82% 100%, 0 100%)" }}
            >
              Get started
            </a>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-label="Toggle menu"
              aria-expanded={open}
              className="ml-1 grid h-9 w-9 place-items-center md:hidden"
            >
              <span className="flex flex-col gap-1.5">
                <span className="h-0.5 w-5 bg-ink" />
                <span className="h-0.5 w-5 bg-ink" />
              </span>
            </button>
          </div>
        </nav>

        {open && (
          <div className="border-t border-hairline bg-paper px-5 py-4 md:hidden">
            <div className="flex flex-col gap-3">
              {LINKS.map((l) => (
                <a
                  key={l.label}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="font-mono text-sm uppercase tracking-wide text-ink"
                >
                  {l.label}
                </a>
              ))}
            </div>
          </div>
        )}
      </header>
    </>
  );
}
