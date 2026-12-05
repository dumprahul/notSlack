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
} from "lucide-react";
import { BUSINESS } from "../../lib/treasury-data";

const NAV = [
  { href: "/configure", label: "Configurations", icon: SlidersHorizontal },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/treasury", label: "Treasury", icon: Wallet },
  { href: "/requests", label: "Requests", icon: ArrowLeftRight },
  { href: "/suppliers", label: "Suppliers", icon: Building2 },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/members", label: "Members", icon: Users },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppSidebar() {
  const pathname = usePathname();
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
      <button className="mx-3 mb-3 flex items-center justify-between rounded-lg border border-hairline bg-white px-2.5 py-2 text-left hover:border-hairline-strong">
        <span className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded bg-indigo/10 text-[11px] font-bold text-indigo">
            NL
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-[13px] font-medium text-ink">{BUSINESS.name}</span>
            <span className="font-mono text-[10px] text-ink-subtle">{BUSINESS.slug}</span>
          </span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-ink-subtle" />
      </button>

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
          <ShieldCheck className="h-3.5 w-3.5 text-[#15803d]" /> Vault active
        </span>
        <p className="mt-1 font-mono text-[10px] leading-relaxed text-ink-subtle">
          0xGov {BUSINESS.gov}
        </p>
        <p className="font-mono text-[10px] text-ink-subtle">
          Time lock · 24h
        </p>
      </div>

      {/* user chip */}
      <div className="flex items-center gap-2.5 border-t border-hairline px-4 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-indigo text-[12px] font-bold text-white">
          A
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-[13px] font-medium text-ink">Arjun</span>
          <span className="font-mono text-[10px] text-ink-subtle">Owner</span>
        </span>
      </div>
    </aside>
  );
}
