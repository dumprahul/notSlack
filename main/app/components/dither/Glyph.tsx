"use client";

import { useCallback } from "react";
import { DitherCanvas, type DitherRender } from "./DitherCanvas";

type Kind = "diamond" | "bolt" | "lock";

/**
 * Indigo horizontal-scanline dithered glyphs. Each shape is defined by a
 * signed-distance-ish mask; rows of indigo dashes fill the interior, their
 * length jittering over time so the glyph reads as "assembling". Original
 * geometric forms (no copyrighted artwork).
 */
function inside(kind: Kind, nx: number, ny: number): boolean {
  // nx, ny in 0..1, centered mask
  const x = nx - 0.5;
  const y = ny - 0.5;
  if (kind === "diamond") {
    // rhombus, slightly taller
    return Math.abs(x) / 0.34 + Math.abs(y) / 0.42 < 1;
  }
  if (kind === "bolt") {
    // lightning: two offset slanted bars
    const upper = y < 0 && x > -0.28 + y * 0.9 && x < 0.08 + y * 0.9;
    const lower = y >= 0 && x > -0.08 + y * 0.9 && x < 0.26 + y * 0.9;
    return upper || lower;
  }
  // lock: shackle (ring) + body (rounded rect)
  const body = Math.abs(x) < 0.26 && y > 0.0 && y < 0.36;
  const ringOuter = Math.hypot(x, y + 0.12) < 0.22;
  const ringInner = Math.hypot(x, y + 0.12) < 0.13;
  const shackle = ringOuter && !ringInner && y < 0.02;
  return body || shackle;
}

export function Glyph({ kind, className }: { kind: Kind; className?: string }) {
  const render = useCallback<DitherRender>(
    (ctx, time, w, h) => {
      const cell = 5;
      const cols = Math.ceil(w / cell);
      const rows = Math.ceil(h / cell);
      const t = time / 1000;
      ctx.fillStyle = "#4f46ff";
      for (let r = 0; r < rows; r++) {
        const ny = r / rows;
        for (let c = 0; c < cols; c++) {
          const nx = c / cols;
          if (!inside(kind, nx, ny)) continue;
          // scanline reveal: each row has a shifting phase
          const phase = 0.5 + 0.5 * Math.sin(c * 0.6 + r * 0.25 - t * 1.4);
          if (phase < 0.32) continue;
          ctx.globalAlpha = 0.45 + 0.55 * phase;
          ctx.fillRect(c * cell, r * cell + 1, cell - 1, 1.6);
        }
      }
      ctx.globalAlpha = 1;
    },
    [kind],
  );

  return (
    <div className={className} aria-hidden>
      <DitherCanvas render={render} className="h-full w-full" />
    </div>
  );
}
