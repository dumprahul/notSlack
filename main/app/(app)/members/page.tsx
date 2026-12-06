"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { useState } from "react";
import { type Member } from "../../lib/treasury-data";
import { usePortal, short } from "../../lib/portal";
import { NotLive } from "../../components/app/NotLive";
import { AddToTeam } from "../../components/app/TeamDialogs";
import { UserPlus, MinusCircle, Loader2 } from "lucide-react";

const ROLE_TINT: Record<string, string> = {
  OWNER: "#4f46ff",
  ADMIN: "#4f46ff",
  REQUESTER: "#2775ca",
  FAST_APPROVER: "#15803d",
  RECOVERY: "#b45309",
  GUARDIAN: "#b91c1c",
  VETOER: "#b91c1c",
  AGENT: "#7c3aed",
};

function avatarColor(name: string) {
  const palette = ["#4f46ff", "#15803d", "#b45309", "#2775ca", "#7c3aed"];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

function Row({ m }: { m: Member }) {
  const isAgent = m.roles.includes("AGENT");
  const { isOwner, act } = usePortal();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const revoked = m.status === "revoked";
  return (
    <div className="flex items-center gap-4 border-b border-hairline/70 px-4 py-3.5 last:border-0 hover:bg-black/[0.02]">
      <span
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white"
        style={{ background: avatarColor(m.name) }}
      >
        {m.name.charAt(0)}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="text-[14px] font-medium text-ink">{m.name}</span>
        <span className="font-mono text-[11px] text-ink-subtle">{m.email ? `${m.email} · ` : ""}{short(m.address)}</span>
        {msg && <span className="mt-0.5 text-[11px] text-ink-muted">{msg}</span>}
      </span>

      <span className="ml-4 hidden flex-wrap gap-1.5 md:flex">
        {m.roles.map((r) => (
          <span
            key={r}
            className="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide"
            style={{ background: `${ROLE_TINT[r] ?? "#5c5c5c"}1a`, color: ROLE_TINT[r] ?? "#5c5c5c" }}
          >
            {r}
          </span>
        ))}
      </span>

      <span className="ml-auto flex items-center gap-3">
        <span className={`inline-flex items-center gap-1 text-[12px] ${revoked ? "text-ink-subtle" : "text-[#15803d]"}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${revoked ? "bg-ink-subtle" : "bg-[#15803d]"}`} /> {revoked ? "Revoked" : "Active"}
        </span>
        {isOwner && !revoked && m.id && !m.roles.includes("OWNER") && (
          <button
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Revoke ${m.name}? They can no longer act through notSlack.`)) return;
              setBusy(true);
              try {
                setMsg((await act<{ next: string }>("revoke", { kind: m.kind ?? "member", id: m.id })).next);
              } catch (e) {
                setMsg((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
            aria-label={`Revoke ${m.name}`}
            className="grid h-7 w-7 place-items-center rounded-md border border-hairline text-ink-subtle hover:border-[#b91c1c]/40 hover:text-[#b91c1c]"
            title={isAgent ? "Revoke wallet + API key" : "Revoke wallet"}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MinusCircle className="h-3.5 w-3.5" />}
          </button>
        )}
      </span>
    </div>
  );
}

export default function MembersPage() {
  const { live, members, isOwner } = usePortal();
  const [inviting, setInviting] = useState(false);
  const people = members.filter((m) => m.kind !== "agent");
  if (!live)
    return (
      <>
        <AppTopbar greeting="Members" />
        <NotLive />
      </>
    );
  return (
    <>
      <AppTopbar
        greeting="Members"
        action={
          isOwner ? (
            <button onClick={() => setInviting(true)} className="flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 font-mono text-[12px] uppercase tracking-wide text-white hover:opacity-90">
              <UserPlus className="h-3.5 w-3.5" /> Invite member
            </button>
          ) : undefined
        }
      />
      <div className="p-5 md:p-8">
        <p className="mb-4 max-w-2xl text-[14px] leading-relaxed text-ink-muted">
          Who holds which role on the vault. Roles decide who can request, approve,
          veto, or pause — enforced on-chain, not by this app.
        </p>
        <div className="overflow-hidden rounded-xl border border-hairline bg-white">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13px] text-ink-muted">
            <span>{people.length} members</span>
            <span className="font-mono text-[11px]">Roles from the member table</span>
          </div>
          {people.map((m) => (
            <Row key={m.id ?? m.address} m={m} />
          ))}
        </div>
        {inviting && <AddToTeam kind="member" onClose={() => setInviting(false)} />}
      </div>
    </>
  );
}
