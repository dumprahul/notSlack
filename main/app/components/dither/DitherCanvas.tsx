"use client";

import { useEffect, useRef } from "react";

export type DitherRender = (
  ctx: CanvasRenderingContext2D,
  time: number,
  width: number,
  height: number,
) => void;

/**
 * Animated halftone/dither canvas. Scales to devicePixelRatio, re-renders on
 * container resize via ResizeObserver, runs a rAF loop. Under
 * prefers-reduced-motion it paints one static final frame and stops.
 */
export function DitherCanvas({
  render,
  className,
  staticTime = 10_000,
  "aria-hidden": ariaHidden = true,
}: {
  render: DitherRender;
  className?: string;
  staticTime?: number;
  "aria-hidden"?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const parent = canvas.parentElement ?? canvas;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let raf = 0;
    let width = 0;
    let height = 0;
    const start = performance.now();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = parent.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduced) {
        ctx.clearRect(0, 0, width, height);
        render(ctx, staticTime, width, height);
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    resize();

    if (!reduced) {
      const loop = (now: number) => {
        ctx.clearRect(0, 0, width, height);
        render(ctx, now - start, width, height);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [render, staticTime]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden={ariaHidden}
      className={className}
    />
  );
}
