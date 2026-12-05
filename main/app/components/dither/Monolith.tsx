"use client";

import { useCallback } from "react";
import { DitherCanvas, type DitherRender } from "./DitherCanvas";

/**
 * Black & light-gray halftone "monolith" — an architectural block rendered as a
 * dot matrix with a lighter diagonal light-shaft carved through it, shimmering
 * slowly. Pure neutral (no indigo) to read as the heavy, manual status quo.
 */
export function Monolith({ className }: { className?: string }) {
  const render = useCallback<DitherRender>((ctx, time, w, h) => {
    const cell = 6;
    const cols = Math.ceil(w / cell);
    const rows = Math.ceil(h / cell);
    const t = time / 1000;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const nx = c / cols;
        const ny = r / rows;
        // a tapering column form + a diagonal light shaft
        const shaft = Math.abs(nx - 0.42 - ny * 0.12);
        const lit = shaft < 0.16 && ny > 0.1 && ny < 0.72;
        // ordered-ish noise so the block has texture
        const noise =
          0.5 +
          0.5 *
            Math.sin(c * 0.9 + r * 0.6 + Math.sin(r * 0.2 + t * 0.3) * 1.5);
        const base = lit ? 0.78 : 0.14;
        const v = Math.min(1, base + noise * (lit ? 0.22 : 0.18));
        const g = Math.floor(v * 255);
        const size = lit ? 2.4 : 3.2;
        ctx.fillStyle = `rgb(${g},${g},${g})`;
        ctx.fillRect(c * cell + (cell - size) / 2, r * cell + (cell - size) / 2, size, size);
      }
    }
  }, []);

  return (
    <div className={className} aria-hidden>
      <DitherCanvas render={render} className="h-full w-full" />
    </div>
  );
}
