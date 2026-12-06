"use client";

import { useEffect, useState } from "react";
import { usePortal } from "./portal";

export interface OnboardStatus {
  businessId: string;
  slug: string;
  gov: string | null;
  vault: string | null;
  running: boolean;
  status?: "running" | "done" | "failed";
  step?: number;
  log?: { at: string; line: string }[];
  error?: string;
  readBack?: { ok: boolean; checks: { group: string; name: string; ok: boolean; detail?: string }[]; failed: { group: string; name: string; ok: boolean; detail?: string }[] };
  agentKeys?: { name: string; apiKey: string }[];
}

/** Polls onboardStatus every 3s while a run is going; keeps agent API keys (returned once) once they arrive. */
export function useOnboarding(businessId: string | undefined, enabled = true, takeKeys = true) {
  const { api, refresh } = usePortal();
  const [st, setSt] = useState<OnboardStatus>();
  const [keys, setKeys] = useState<{ name: string; apiKey: string }[]>([]);
  const [err, setErr] = useState<string>();
  const [nonce, setNonce] = useState(0); // bump to poll again (after Resume)
  useEffect(() => {
    if (!businessId || !enabled) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await api<OnboardStatus>("onboardStatus", { businessId, takeKeys });
        if (stop) return;
        setSt(s);
        setErr(undefined);
        if (s.agentKeys?.length) setKeys(s.agentKeys);
        if (s.status === "running" || s.running) timer = setTimeout(tick, 3000);
        else void refresh();
      } catch (e) {
        if (!stop) setErr((e as Error).message);
        timer = setTimeout(tick, 6000);
      }
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [businessId, enabled, takeKeys, api, refresh, nonce]);
  return {
    status: st,
    keys,
    error: err,
    restart: () => {
      setSt((s) => (s ? { ...s, status: "running", error: undefined } : s));
      setNonce((n) => n + 1);
    },
  };
}
