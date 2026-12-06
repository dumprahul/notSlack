"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import {
  LayoutDashboard,
  Wallet,
  ArrowLeftRight,
  Users,
  Bot,
  Building2,
  Settings,
  SlidersHorizontal,
  ShieldCheck,
  ChevronDown,
  Receipt,
} from "lucide-react";
import { usePrivy } from "@privy-io/react-auth";
import { useState } from "react";
import { LogOut, Plus } from "lucide-react";
import { usePortal, short } from "../../lib/portal";

const NAV = [
  { href: "/configure", label: "Configurations", icon: SlidersHorizontal },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/treasury", label: "Treasury", icon: Wallet },
  { href: "/requests", label: "Requests", icon: ArrowLeftRight },
  { href: "/transactions", label: "Transactions", icon: Receipt },
  { href: "/suppliers", label: "Suppliers", icon: Building2 },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/members", label: "Members", icon: Users },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppSidebar() {
  const pathname = usePathname();
  const { logout } = usePrivy();
  const { business, businesses, selectBusiness, user, overview, live, isOwner } = usePortal();
  const [open, setOpen] = useState(false);
  const name = business?.name ?? "No business yet";
  const initials = name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const who = user?.email ?? short(user?.wallet) ?? "Signed in";
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-hairline bg-[#faf9f8] md:flex">
      {/* wordmark */}
      <div className="flex items-center gap-2.5 px-4 py-4">
        <span
          className="grid h-8 w-8 place-items-center bg-ink text-paper"
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 72%, 72% 100%, 0 100%)" }}
        >
          <span className="font-mono text-[15px] font-bold leading-none">nS</span>
        </span>
        <span className="font-mono text-[15px] font-bold tracking-tight text-ink">
          notSlack
        </span>
      </div>

      {/* business switcher */}
      <div className="relative mx-3 mb-3">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center justify-between rounded-lg border border-hairline bg-white px-2.5 py-2 text-left hover:border-hairline-strong"
        >
          <span className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded bg-indigo/10 text-[11px] font-bold text-indigo">{initials}</span>
            <span className="flex flex-col leading-tight">
              <span className="text-[13px] font-medium text-ink">{name}</span>
              <span className="font-mono text-[10px] text-ink-subtle">{business?.slug ?? "run the setup wizard"}</span>
            </span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 text-ink-subtle" />
        </button>
        {open && (
          <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-lg border border-hairline bg-white shadow-lg">
            {businesses.map((b) => (
              <button
                key={b.id}
                onClick={() => {
                  selectBusiness(b.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between px-3 py-2 text-left text-[13px] hover:bg-black/[0.04] ${b.id === business?.id ? "font-medium text-ink" : "text-ink-muted"}`}
              >
                <span>{b.name}</span>
                <span className="font-mono text-[10px] uppercase text-ink-subtle">{b.live ? b.role : b.onboarding}</span>
              </button>
            ))}
            <Link
              href="/configure?new=1"
              onClick={() => {
                selectBusiness(null);
                setOpen(false);
              }}
              className="flex items-center gap-1.5 border-t border-hairline px-3 py-2 text-[13px] text-indigo hover:bg-black/[0.04]"
            >
              <Plus className="h-3.5 w-3.5" /> New business
            </Link>
          </div>
        )}
      </div>

      <nav className="flex-1 px-3">
        {NAV.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] transition-colors ${
                active
                  ? "bg-ink font-medium text-paper"
                  : "text-ink-muted hover:bg-black/[0.04] hover:text-ink"
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {/* vault status card */}
      <div className="mx-3 mb-3 rounded-lg border border-hairline bg-white p-3">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
          <ShieldCheck className={`h-3.5 w-3.5 ${overview?.paused ? "text-[#b91c1c]" : live ? "text-[#15803d]" : "text-ink-subtle"}`} />
          {overview?.paused ? "Vault paused" : live ? "Vault active" : business?.onboarding === "running" ? "Setting up…" : "Not set up yet"}
        </span>
        {business?.gov && <p className="mt-1 font-mono text-[10px] leading-relaxed text-ink-subtle">0xGov {short(business.gov)}</p>}
        {overview && <p className="font-mono text-[10px] text-ink-subtle">Time lock · {overview.timeLock.text}</p>}
      </div>

      {/* user chip */}
      <div className="flex items-center gap-2.5 border-t border-hairline px-4 py-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-indigo text-[12px] font-bold text-white">
          {(who[0] ?? "?").toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-[13px] font-medium text-ink">{who}</span>
          <span className="font-mono text-[10px] text-ink-subtle">
            {isOwner ? "Owner" : business ? (business.roles.join(" · ") || "Member") : "No business"}
          </span>
        </span>
        <button aria-label="Sign out" title="Sign out" onClick={() => void logout()} className="grid h-7 w-7 place-items-center rounded-md text-ink-subtle hover:bg-black/[0.05] hover:text-ink">
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    </aside>
  );
}
