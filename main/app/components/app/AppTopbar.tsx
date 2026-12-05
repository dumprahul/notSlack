"use client";

import { Search, Bell, Settings2, SlidersHorizontal } from "lucide-react";

export function AppTopbar({
  greeting,
  action,
}: {
  greeting: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-hairline bg-paper/85 px-5 backdrop-blur-md md:px-8">
      <h1 className="font-serif text-2xl tracking-[-0.01em] text-ink">{greeting}</h1>
      <div className="flex items-center gap-1.5">
        <button
          aria-label="Search"
          className="grid h-9 w-9 place-items-center rounded-lg text-ink-muted hover:bg-black/[0.05] hover:text-ink"
        >
          <Search className="h-4 w-4" />
        </button>
        <button
          aria-label="Notifications"
          className="relative grid h-9 w-9 place-items-center rounded-lg text-ink-muted hover:bg-black/[0.05] hover:text-ink"
        >
          <Bell className="h-4 w-4" />
          <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-indigo" />
        </button>
        <button
          aria-label="Settings"
          className="grid h-9 w-9 place-items-center rounded-lg text-ink-muted hover:bg-black/[0.05] hover:text-ink"
        >
          <Settings2 className="h-4 w-4" />
        </button>
        {action ?? (
          <button
            className="ml-1 flex items-center gap-1.5 rounded-lg border border-hairline-strong bg-white px-3 py-1.5 font-mono text-[12px] uppercase tracking-wide text-ink hover:border-ink"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Customize
          </button>
        )}
      </div>
    </header>
  );
}
