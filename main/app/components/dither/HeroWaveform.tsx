"use client";

import { useCallback } from "react";
import { DitherCanvas, type DitherRender } from "./DitherCanvas";

/**
 * Indigo halftone "data skyline" — two mountain-like masses (one lower-left,
 * one taller on the right) built from rows of horizontal dashes of varying
 * length. The field drifts slowly and continuously, like data streaming
 * sideways, with the center kept sparse so the hero text stays readable.
 *
 * Motion is ambient (slow, looping) — not cursor- or scroll-reactive.
 */
export function HeroWaveform({ className }: { className?: string }) {
  const render = useCallback<DitherRender>((ctx, time, w, h) => {
    const indigo = "#4f46ff";
    const rowH = 6; // vertical spacing between dash-rows
    const unit = 7; // horizontal grid unit for dash placement
    const rows = Math.ceil(h / rowH);
    const cols = Math.ceil(w / unit);
    const t = time / 1000;

    // Two skyline masses defined by a peak x-position and spread.
    // Heights are fractions of canvas height measured up from the bottom.
    const leftPeakX = w * 0.08;
    const rightPeakX = w * 0.95;

    const massHeight = (x: number) => {
      // left mass: moderate, broad
      const dl = Math.abs(x - leftPeakX) / (w * 0.26);
      const left = Math.max(0, 1 - dl) * 0.52;
      // right mass: taller, narrower, reaching up the right edge
      const dr = Math.abs(x - rightPeakX) / (w * 0.3);
      const right = Math.max(0, 1 - dr) * 0.92;
      return Math.max(left, right);
    };

    ctx.fillStyle = indigo;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const ny = 1 - r / rows; // 0 at top, 1 at bottom
      for (let c = 0; c < cols; c++) {
        const x = c * unit;
        const silhouette = massHeight(x);
        // only draw inside the mass silhouette (below its height line)
        if (ny > silhouette) continue;

        // streaming shimmer: a slow travelling wave gates which dashes show,
        // plus a stable hash so the texture reads as structured data rows
        const hash = Math.sin(c * 12.9898 + r * 4.1414) * 43758.5453;
        const rnd = hash - Math.floor(hash);
        const wave = 0.5 + 0.5 * Math.sin(c * 0.18 - t * 0.9 + r * 0.25);
        const gate = rnd * 0.6 + wave * 0.5;
        if (gate < 0.5) continue;

        // dash length grows toward the base of the mass and with the wave
        const depth = silhouette > 0 ? 1 - ny / silhouette : 0; // 0 top →1 base
        const len = unit * (0.35 + depth * 0.5) + wave * 3;
        const alpha = 0.3 + depth * 0.55 + wave * 0.15;
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.fillRect(x, y + rowH / 2 - 1, Math.max(2, len - 1.5), 2);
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
