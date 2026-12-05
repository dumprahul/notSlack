"use client";

/** Dark live-table mock with filter chips, status chips, floating name tags. */
export function TableMock() {
  const rows = [
    { s: "Meridian", mark: "◆", type: "Supplier", tint: "#c4b5fd" },
    { s: "Bluecraft", mark: "◣", type: "Customer", tint: "#a7f3d0" },
    { s: "Northwind", mark: "⬡", type: "Customer", tint: "#a7f3d0" },
    { s: "Heliogen", mark: "✦", type: "Customer", tint: "#a7f3d0" },
    { s: "Ostra", mark: "◎", type: "Supplier", tint: "#c4b5fd" },
  ];
  return (
    <div className="relative h-full w-full bg-[#0d0d0d] p-3">
      <div className="mb-2 flex items-center gap-2 text-[12px] text-white/50">
        <span>☰ All · 9</span>
        <span>⌄</span>
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        <span className="flex items-center gap-1 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-sky-300">
          Type is Supplier <span className="text-white/40">✕</span>
        </span>
        <span className="flex items-center gap-1 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-sky-300">
          Amount &gt; 1K <span className="text-white/40">✕</span>
        </span>
        <span className="rounded border border-dashed border-white/15 px-2 py-0.5 text-[11px] text-white/40">
          + Add
        </span>
      </div>
      <table className="w-full text-left text-[12px]">
        <thead>
          <tr className="text-white/40">
            <th className="py-1.5 font-normal">Company</th>
            <th className="font-normal">Type</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.s} className="border-t border-white/5">
              <td className="py-1.5">
                <span className="flex items-center gap-2 text-white">
                  <span className="grid h-4 w-4 place-items-center rounded bg-white/10 text-[10px]">{r.mark}</span>
                  {r.s}
                </span>
              </td>
              <td>
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-medium text-black"
                  style={{ background: r.tint }}
                >
                  {r.type}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* floating collaborator tags */}
      <span className="absolute left-1/2 top-6 -translate-x-1/2 rounded bg-[#fde047] px-2 py-0.5 text-[10px] font-bold text-black shadow">
        ALICE ▾
      </span>
      <span className="absolute right-6 top-24 rounded bg-[#c4b5fd] px-2 py-0.5 text-[10px] font-bold text-black shadow">
        BOB
      </span>
      <span className="absolute left-4 bottom-10 rounded bg-[#fdba9a] px-2 py-0.5 text-[10px] font-bold text-black shadow">
        TOM
      </span>
    </div>
  );
}
