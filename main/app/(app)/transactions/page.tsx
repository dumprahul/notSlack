"use client";

import { AppTopbar } from "../../components/app/AppTopbar";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePortal } from "../../lib/portal";
import { NotLive } from "../../components/app/NotLive";
import { ArrowUpRight, Loader2, RefreshCw, Search } from "lucide-react";

/** One row of the business's ledger (POST /api/portal/transactions). */
interface ChainTx {
  hash: string;
  block: string | null;
  at: string;
  from: string;
  fromName: string | null;
  to: string | null;
  toName: string | null;
  value: string;
  tag: string;
  label: string;
  status: "success" | "reverted" | "pending";
  gasUsed: string | null;
  feeEth: string | null;
  requestId: string | null;
  details: { fn?: string; args?: Record<string, string>; txId?: string; innerFailed?: boolean };
}

const EXPLORER = "https://sepolia.basescan.org";

const GROUPS = [
  { id: "all", label: "All" },
  { id: "payments", label: "Payments" },
  { id: "swaps", label: "Swaps" },
  { id: "changes", label: "Settings & suppliers" },
  { id: "setup", label: "Setup" },
  { id: "money_in", label: "Deposits" },
  { id: "gas", label: "Gas" },
] as const;
type Group = (typeof GROUPS)[number]["id"];

function groupOf(tag: string): Exclude<Group, "all"> | "other" {
  const head = tag.split(".")[0];
  if (head === "setup") return "setup";
  if (head === "gas") return "gas";
  if (head === "deposit" || head === "faucet") return "money_in";
  if (["pay", "pay_large", "agent_pay", "agent_auto_pay"].includes(head)) return "payments";
  if (head === "swap" || head === "agent_swap") return "swaps";
  if (head.startsWith("set_") || ["pause", "unpause", "settings", "timelock"].includes(head)) return "changes";
  return "other";
}

/** Colour per group so the tag chips scan at a glance. */
const TONE: Record<string, { bg: string; fg: string }> = {
  payments: { bg: "#ecebff", fg: "#4f46ff" },
  swaps: { bg: "#e6f4f1", fg: "#0f766e" },
  changes: { bg: "#fdf1e3", fg: "#b45309" },
  setup: { bg: "#efefec", fg: "#57534e" },
  money_in: { bg: "#e8f5ec", fg: "#15803d" },
  gas: { bg: "#f1f0f5", fg: "#6b6880" },
  other: { bg: "#f1f0f5", fg: "#6b6880" },
};

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const eth = (s: string | null) => (s == null ? "—" : `${Number(s).toLocaleString("en-US", { maximumFractionDigits: 7 })} ETH`);

function Party({ name, address }: { name: string | null; address: string | null }) {
  if (!address) return <span className="text-ink-subtle">new contract</span>;
  return (
    <a href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer" className="hover:text-indigo" title={address}>
      {name ? <span className="text-ink">{name}</span> : <span className="font-mono">{short(address)}</span>}
    </a>
  );
}

function StatusBadge({ t }: { t: ChainTx }) {
  if (t.status === "pending")
    return <span className="inline-flex items-center gap-1 rounded bg-[#f1f0f5] px-1.5 py-0.5 text-[11px] text-ink-muted"><Loader2 className="h-3 w-3 animate-spin" /> pending</span>;
  if (t.status === "reverted" || t.details.innerFailed)
    return <span className="rounded bg-[#fdecec] px-1.5 py-0.5 text-[11px] font-medium text-[#b91c1c]">{t.status === "reverted" ? "reverted" : "failed inside"}</span>;
  return <span className="rounded bg-[#e8f5ec] px-1.5 py-0.5 text-[11px] font-medium text-[#15803d]">success</span>;
}

function Row({ t }: { t: ChainTx }) {
  const g = groupOf(t.tag);
  const tone = TONE[g];
  return (
    <div className="grid grid-cols-1 gap-2 border-b border-hairline/70 px-4 py-3 text-[13px] last:border-0 hover:bg-black/[0.02] md:grid-cols-[110px_minmax(0,1fr)_200px_110px_120px] md:items-center md:gap-4">
      <span className="font-mono text-[11.5px] text-ink-subtle">
        {when(t.at)}
        {t.block && <span className="block text-[10.5px]">#{t.block}</span>}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="rounded px-1.5 py-0.5 font-mono text-[11px]" style={{ background: tone.bg, color: tone.fg }}>{t.tag}</span>
          {t.requestId && (
            <Link href="/requests" className="font-mono text-[10.5px] text-ink-subtle hover:text-indigo">
              request {t.requestId.slice(0, 8)}
            </Link>
          )}
        </span>
        <span className="truncate text-ink" title={t.label}>{t.label}</span>
      </span>
      <span className="text-[12px] text-ink-muted">
        <Party name={t.fromName} address={t.from} /> <span className="text-ink-subtle">→</span> <Party name={t.toName} address={t.to} />
      </span>
      <span><StatusBadge t={t} /></span>
      <span className="flex items-center justify-between gap-2 md:justify-end">
        <span className="font-mono text-[11px] text-ink-subtle" title={t.gasUsed ? `${Number(t.gasUsed).toLocaleString()} gas` : undefined}>{eth(t.feeEth)}</span>
        <a href={`${EXPLORER}/tx/${t.hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-mono text-[11px] text-indigo hover:underline" title={t.hash}>
          {t.hash.slice(0, 8)} <ArrowUpRight className="h-3 w-3" />
        </a>
      </span>
    </div>
  );
}

export default function TransactionsPage() {
  const { live, business, api } = usePortal();
  const [txs, setTxs] = useState<ChainTx[]>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState<Group>("all");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    if (!business?.id) return;
    setBusy(true);
    try {
      setTxs(await api<ChainTx[]>("transactions", { businessId: business.id }));
      setErr(undefined);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [api, business?.id]);

  useEffect(() => {
    if (!live) return;
    void load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [live, load]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: txs?.length ?? 0 };
    for (const t of txs ?? []) c[groupOf(t.tag)] = (c[groupOf(t.tag)] ?? 0) + 1;
    return c;
  }, [txs]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (txs ?? []).filter(
      (t) =>
        (group === "all" || groupOf(t.tag) === group) &&
        (!needle ||
          [t.hash, t.tag, t.label, t.from, t.to ?? "", t.fromName ?? "", t.toName ?? "", ...Object.values(t.details.args ?? {})].some((s) =>
            s.toLowerCase().includes(needle),
          )),
    );
  }, [txs, group, q]);

  const fees = useMemo(() => shown.reduce((s, t) => s + Number(t.feeEth ?? 0), 0), [shown]);

  if (!live)
    return (
      <>
        <AppTopbar greeting="Transactions" />
        <NotLive />
      </>
    );
  return (
    <>
      <AppTopbar
        greeting="Transactions"
        action={
          <button onClick={load} disabled={busy} className="flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-2 font-mono text-[12px] uppercase tracking-wide text-ink-muted hover:text-ink disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} /> Refresh
          </button>
        }
      />
      <div className="p-5 md:p-8">
        <p className="mb-4 max-w-2xl text-[14px] leading-relaxed text-ink-muted">
          Every on-chain transaction of this business: account setup, supplier and settings changes, payments, swaps,
          deposits and the gas sent to your team. Each one is tagged with what it did. Older history fills in as the
          indexer scans back to the day the account was created.
        </p>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          {GROUPS.map((g) => (
            <button
              key={g.id}
              onClick={() => setGroup(g.id)}
              className={`rounded-full border px-3 py-1 text-[12px] ${group === g.id ? "border-ink bg-ink text-paper" : "border-hairline bg-white text-ink-muted hover:text-ink"}`}
            >
              {g.label}
              <span className="ml-1.5 font-mono text-[10.5px] opacity-70">{counts[g.id] ?? 0}</span>
            </button>
          ))}
          <label className="ml-auto flex w-full items-center gap-2 rounded-lg border border-hairline bg-white px-2.5 py-1.5 sm:w-64">
            <Search className="h-3.5 w-3.5 text-ink-subtle" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tag, address, hash…" className="w-full bg-transparent text-[12.5px] text-ink outline-none" />
          </label>
        </div>

        <div className="overflow-hidden rounded-xl border border-hairline bg-white">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13px] text-ink-muted">
            <span>{shown.length} transactions</span>
            <span className="font-mono text-[11px]">gas paid {eth(String(fees))}</span>
          </div>
          {err && <p className="px-4 py-3 text-[13px] text-[#b91c1c]">{err}</p>}
          {!txs && !err && (
            <p className="flex items-center gap-2 px-4 py-6 text-[13px] text-ink-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          )}
          {txs && shown.length === 0 && <p className="px-4 py-6 text-[13px] text-ink-muted">No transactions here yet.</p>}
          {shown.map((t) => <Row key={t.hash} t={t} />)}
        </div>
      </div>
    </>
  );
}
