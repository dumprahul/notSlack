"use client";

import Link from "next/link";
import { Loader2, Wand2, AlertTriangle } from "lucide-react";
import { usePortal } from "../../lib/portal";

/** Shown by data pages until the selected business is live on chain. Returns null once it is. */
export function NotLive() {
  const { ready, live, business, isOwner, error } = usePortal();
  if (ready && live) return null;
  const body = !ready ? (
    <Loader2 className="mx-auto h-5 w-5 animate-spin text-ink-subtle" />
  ) : business?.onboarding === "running" ? (
    <>
      <Loader2 className="mx-auto h-6 w-6 animate-spin text-indigo" />
      <p className="mt-3 text-[14px] text-ink">{business.name} is being set up on-chain.</p>
      <Link href="/configure" className="mt-3 inline-block text-[13px] text-indigo hover:underline">Watch progress →</Link>
    </>
  ) : business && !isOwner ? (
    <p className="text-[14px] text-ink-muted">{business.name} isn&apos;t live yet. The owner is still setting it up.</p>
  ) : (
    <>
      {business?.onboarding === "failed" && (
        <p className="mb-3 flex items-center justify-center gap-1.5 text-[13px] text-[#b91c1c]">
          <AlertTriangle className="h-4 w-4" /> Setup stopped. Open Configurations to resume.
        </p>
      )}
      <p className="text-[14px] text-ink-muted">No live treasury yet. Set up your business to see balances, requests and your team.</p>
      <Link href="/configure" className="mx-auto mt-4 inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-[13px] font-medium text-paper hover:opacity-90">
        <Wand2 className="h-4 w-4" /> Open Configurations
      </Link>
    </>
  );
  return (
    <div className="grid min-h-[60vh] place-items-center p-6">
      <div className="max-w-md text-center">
        {body}
        {error && <p className="mt-4 font-mono text-[11px] text-[#b91c1c]">{error}</p>}
      </div>
    </div>
  );
}
