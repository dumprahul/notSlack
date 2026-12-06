"use client";

import { GITHUB_URL, X_URL } from "../lib/site";

const COLS = [
  { h: "Product", links: ["Treasury", "Payments", "Swaps", "Approvals", "AI Agents"] },
  { h: "Resources", links: ["Docs", "Changelog", "Security", "Status"] },
  { h: "Company", links: ["About", "Careers", "Blog", "Contact"] },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-hairline bg-paper">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-[1.5fr_repeat(3,1fr)] md:px-8">
        <div>
          <span className="flex items-center gap-2.5">
            <span
              className="grid h-8 w-8 place-items-center bg-ink text-paper"
              style={{ clipPath: "polygon(0 0, 100% 0, 100% 72%, 72% 100%, 0 100%)" }}
            >
              <span className="font-mono text-[15px] font-bold leading-none">nS</span>
            </span>
            <span className="font-mono text-[15px] font-bold tracking-tight text-ink">
              notSlack
            </span>
          </span>
          <p className="mt-4 max-w-xs text-[13px] leading-relaxed text-ink-muted">
            Programmatic finance for businesses. The treasury that runs itself by
            rules.
          </p>
          <div className="mt-5 flex gap-3 font-mono text-[12px] text-ink-muted">
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="hover:text-indigo">GitHub ↗</a>
            <a href={X_URL} target="_blank" rel="noopener noreferrer" className="hover:text-indigo">X ↗</a>
          </div>
        </div>
        {COLS.map((col) => (
          <div key={col.h}>
            <p className="eyebrow mb-3 text-ink-subtle">{col.h}</p>
            <ul className="space-y-2">
              {col.links.map((l) => (
                <li key={l}>
                  <a href="#" className="text-[13px] text-ink-muted hover:text-ink">
                    {l}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-hairline">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 font-mono text-[11px] text-ink-subtle md:px-8">
          <span>© 2026 notSlack</span>
          <span>Built for the chain.</span>
        </div>
      </div>
      <div className="h-2 w-full bg-black" />
    </footer>
  );
}
