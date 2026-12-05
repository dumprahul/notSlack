"use client";

import {
  Mail,
  FileDown,
  Trash2,
  Upload,
  Building2,
  ArrowUpRight,
  Plus,
  ChevronLeft,
} from "lucide-react";

/** Dark command-palette mock — actions for a selected set of payments. */
export function CommandMock() {
  const sections = [
    {
      label: "Record Selection",
      items: [
        { icon: Mail, label: "Send approval request", kbd: "" },
        { icon: FileDown, label: "Export selection as CSV", active: true },
        { icon: Trash2, label: "Cancel 3 payments" },
      ],
    },
    {
      label: "Payments object",
      items: [
        { icon: Upload, label: "Import invoices" },
        { icon: Building2, label: "Create supplier" },
      ],
    },
    {
      label: "Navigate",
      items: [
        { icon: ArrowUpRight, label: "Go to Approvals", kbd: "G" },
        { icon: ArrowUpRight, label: "Go to Agents", kbd: "G" },
      ],
    },
  ];
  return (
    <div className="h-full w-full bg-[#0d0d0d] p-3">
      <div className="mb-2 flex items-center justify-end gap-1.5">
        <span className="flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[11px] text-white/80">
          <Plus className="h-3 w-3" /> New
        </span>
      </div>
      <div className="rounded-lg border border-white/10 bg-[#161616]">
        <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-white/50">
          <ChevronLeft className="h-3.5 w-3.5" />
          <span className="text-[12px]">Type anything…</span>
        </div>
        <div className="max-h-[260px] overflow-hidden p-1.5">
          {sections.map((sec) => (
            <div key={sec.label} className="mb-1">
              <p className="px-2 py-1 text-[10px] uppercase tracking-wider text-white/35">
                {sec.label}
              </p>
              {sec.items.map((it) => (
                <div
                  key={it.label}
                  className={`flex items-center justify-between rounded-md px-2 py-1.5 text-[12px] ${
                    "active" in it && it.active
                      ? "bg-white/10 text-white"
                      : "text-white/80"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <it.icon className="h-3.5 w-3.5 text-white/60" />
                    {it.label}
                  </span>
                  {"kbd" in it && it.kbd && (
                    <span className="rounded border border-white/15 px-1.5 text-[10px] text-white/50">
                      {it.kbd}
                    </span>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
