"use client";

import { usePrivy } from "@privy-io/react-auth";
import { ShieldCheck, Mail, Loader2 } from "lucide-react";

/** Everything under (app) needs a Privy session; this is the sign-in screen. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { ready, authenticated, login } = usePrivy();
  if (!ready)
    return (
      <div className="grid min-h-screen place-items-center bg-paper">
        <Loader2 className="h-5 w-5 animate-spin text-ink-subtle" />
      </div>
    );
  if (authenticated) return <>{children}</>;
  return (
    <div className="grid min-h-screen place-items-center bg-paper p-6">
      <div className="w-full max-w-sm rounded-2xl border border-hairline bg-white p-7 text-center">
        <span
          className="mx-auto grid h-11 w-11 place-items-center bg-ink text-paper"
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 72%, 72% 100%, 0 100%)" }}
        >
          <span className="font-mono text-[17px] font-bold leading-none">nS</span>
        </span>
        <h1 className="mt-5 text-[22px] font-semibold tracking-tight text-ink">Sign in to notSlack</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-muted">
          Owners set up their treasury here. Team members sign in with the email the owner invited.
        </p>
        <button
          onClick={() => login()}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-ink py-3 text-[14px] font-medium text-paper hover:opacity-90"
        >
          <Mail className="h-4 w-4" /> Continue with email or Google
        </button>
        <p className="mt-4 flex items-center justify-center gap-1.5 font-mono text-[11px] text-ink-subtle">
          <ShieldCheck className="h-3.5 w-3.5" /> A wallet is created for you by Privy · Base Sepolia
        </p>
      </div>
    </div>
  );
}
