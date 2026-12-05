"use client";

import { useSyncExternalStore } from "react";

/**
 * Tiny in-memory store for the "has the business been configured yet?" flag.
 * Lives at module scope so it is shared across route navigations (Configurations
 * ↔ Settings) within one SPA session, and resets on a full page refresh — which
 * is the demo behaviour we want (refresh = fresh onboarding).
 */

let configured = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function setConfigured(v: boolean) {
  if (configured === v) return;
  configured = v;
  emit();
}

export function useConfigured() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => configured,
    () => false, // server snapshot: always unconfigured at first paint
  );
}
