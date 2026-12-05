"use client";

import { useCallback } from "react";
import { DitherCanvas, type DitherRender } from "./DitherCanvas";

/**
 * Dense gray dot/dash matrix — a "data field" background. Mix of short dashes
 * and dots at varying gray levels, drifting slowly, evoking a stream of records.
 */
export function DataField({ className }: { className?: string }) {
  const render = useCallback<DitherRender>((ctx, time, w, h) => {
    const cell = 8;
    const cols = Math.ceil(w / cell);
    const rows = Math.ceil(h / cell);
    const t = time / 1000;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const seed = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
        const rnd = seed - Math.floor(seed);
        const drift = 0.5 + 0.5 * Math.sin(r * 0.4 + t * 0.5 + c * 0.1);
        if (rnd * drift < 0.34) continue;
        const g = Math.floor(150 + rnd * 95);
        ctx.fillStyle = `rgb(${g},${g},${g})`;
        const dash = rnd > 0.6;
        const len = dash ? cell - 2 : 2.4;
        ctx.fillRect(c * cell, r * cell + cell / 2 - 1, len, 2.2);
      }
    }
  }, []);

  return (
    <div className={className} aria-hidden>
      <DitherCanvas render={render} className="h-full w-full" />
    </div>
  );
}
