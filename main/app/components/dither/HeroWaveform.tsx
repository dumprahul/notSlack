"use client";

import { useCallback } from "react";
import { DitherCanvas, type DitherRender } from "./DitherCanvas";

/**
 * Indigo halftone "waveform skyline" — rows of dots whose length is driven by a
 * layered sine profile, denser toward the edges and sparse in the middle so the
 * centered hero text stays readable. Rows breathe slowly over time.
 */
export function HeroWaveform({ className }: { className?: string }) {
  const render = useCallback<DitherRender>((ctx, time, w, h) => {
    const indigo = "#4f46ff";
    const cell = 7;
    const dot = 2.4;
    const cols = Math.ceil(w / cell);
    const rows = Math.ceil(h / cell);
    const t = time / 1000;
    const midX = cols / 2;

    ctx.fillStyle = indigo;
    for (let r = 0; r < rows; r++) {
      const y = r * cell + cell / 2;
      // vertical envelope: strongest at bottom, fading up
      const vy = r / rows;
      for (let c = 0; c < cols; c++) {
        const x = c * cell + cell / 2;
        // distance from horizontal center, 0..1
        const dx = Math.abs(c - midX) / midX;
        // skyline profile: taller "buildings" toward the sides
        const profile =
          0.5 +
          0.35 * Math.sin(c * 0.22 + t * 0.4) +
          0.25 * Math.sin(c * 0.07 - t * 0.25) +
          0.2 * Math.sin(r * 0.3 + c * 0.1);
        // density: high at edges (dx->1) and lower band (vy->1), low in center
        const density = dx * 0.85 * vy + 0.12 * profile;
        const threshold = 0.55 - vy * 0.15;
        if (density * profile > threshold) {
          const a = Math.min(1, density) * (0.35 + 0.65 * vy);
          ctx.globalAlpha = a;
          ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
        }
      }
    }
    ctx.globalAlpha = 1;
  }, []);

  return (
    <div className={className} aria-hidden>
      <DitherCanvas render={render} className="h-full w-full" />
    </div>
  );
}
