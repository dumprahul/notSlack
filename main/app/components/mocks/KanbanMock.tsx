"use client";

/** Dark payments Kanban mock — Requested / Approved columns of payment cards. */
export function KanbanMock() {
  const cols = [
    {
      name: "Requested",
      tint: "#fdba9a",
      count: 3,
      cards: [
        { s: "Linear", amt: "$960.00", by: "Dev Team", id: "PAY-1" },
        { s: "Figma", amt: "$2,160.00", by: "Design", id: "PAY-4" },
      ],
    },
    {
      name: "Approved",
      tint: "#c4b5fd",
      count: 1,
      cards: [{ s: "Vercel", amt: "$4,200.00", by: "Rahul M.", id: "PAY-6" }],
    },
  ];
  return (
    <div className="h-full w-full bg-[#0d0d0d] p-3">
      <div className="mb-3 flex items-center gap-2 text-[12px] text-white/50">
        <span>☰ All payments · 9</span>
        <span>⌄</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {cols.map((col) => (
          <div key={col.name}>
            <div className="mb-2 flex items-center gap-1.5">
              <span
                className="rounded px-1.5 py-0.5 text-[11px] font-medium text-black"
                style={{ background: col.tint }}
              >
                {col.name}
              </span>
              <span className="text-[11px] text-white/40">{col.count}</span>
            </div>
            <div className="space-y-2">
              {col.cards.map((c) => (
                <div key={c.id} className="rounded-lg border border-white/10 bg-[#161616] p-2.5">
                  <p className="text-[12px] font-medium text-white">{c.s}</p>
                  <p className="mt-1 text-[13px] font-semibold text-white tabular">{c.amt}</p>
                  <p className="mt-1.5 text-[11px] text-white/45">{c.by}</p>
                  <p className="mt-0.5 text-[10px] text-white/30">{c.id}</p>
                </div>
              ))}
              <div className="rounded-lg border border-dashed border-white/10 py-2 text-center text-[11px] text-white/30">
                + New
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
