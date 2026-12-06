/**
 * agents/reports.ts — the pure logic of the four reading agents. No Slack, no network: data in, text out.
 *   Treasury Reporter · Cash-flow Forecaster · Reconciler · Approval Reminder (who/when) · Circuit Breaker (burst)
 */
import type { Act, Req, Tx } from "../feed.js";
import type { Bill } from "../store.js";
import { num } from "./data.js";

const TOKEN_OF = (v: Req) => (String(v.amount ?? "").split(" ")[1] ?? "").trim();
const AMT = (v: Req) => num(String(v.amount ?? "").split(" ")[0]);
const OUTGOING = new Set(["pay", "payLarge", "agentPay", "agentAutoPay", "swap", "agentSwap"]);
const money = (n: number, t: string) => `${n.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${t}`.trim();
const ageMin = (iso: string, now: number) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
const human = (m: number) => (m < 90 ? `${m} min` : m < 36 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);

// ---------------------------------------------------------------- Cash-flow Forecaster
/** Pending outflow per token (open requests + bills due in the next 7 days) against the vault's balance. */
export function forecast(o: any, requests: Req[], bills: Bill[], now = new Date()): string[] {
  const out = new Map<string, number>();
  for (const r of requests) if (r.status === "PENDING" && OUTGOING.has(r.fn)) out.set(TOKEN_OF(r), (out.get(TOKEN_OF(r)) ?? 0) + AMT(r));
  const day = now.getUTCDate();
  for (const b of bills) if (b.day >= day && b.day - day <= 7) out.set(b.token, (out.get(b.token) ?? 0) + num(b.amount));

  const warnings: string[] = [];
  for (const [token, need] of out) {
    if (!token || need <= 0) continue;
    const bal = num((o?.tokens ?? []).find((t: any) => String(t.token).toLowerCase() === token.toLowerCase())?.balance);
    if (need > bal) warnings.push(`🔴 ${money(need, token)} is pending or due within 7 days, but the vault holds only ${money(bal, token)}.`);
    else if (bal > 0 && need / bal >= 0.8) warnings.push(`🟠 Pending requests and bills would use ${Math.round((need / bal) * 100)}% of the ${token} balance (${money(need, token)} of ${money(bal, token)}).`);
  }
  return warnings;
}

// ---------------------------------------------------------------- Reconciler
export function reconcile(requests: Req[], txs: Tx[], now = Date.now()): string[] {
  const issues: string[] = [];
  const okByReq = new Set(txs.filter((t) => t.status === "success" && t.requestId).map((t) => t.requestId!));
  for (const r of requests) {
    if (r.status === "COMPLETED" && OUTGOING.has(r.fn) && !okByReq.has(r.id)) issues.push(`\`${r.id.slice(0, 8)}…\` ${r.fn} ${r.amount ?? ""} is marked completed but has no matching on-chain transaction.`);
    if ((r.status === "APPROVING" || r.status === "REQUESTED" || r.status === "NEW") && ageMin(r.createdAt, now) > 30) issues.push(`\`${r.id.slice(0, 8)}…\` ${r.fn} ${r.amount ?? ""} has been "${r.status.toLowerCase()}" for ${human(ageMin(r.createdAt, now))}.`);
  }
  for (const t of txs) if (t.status === "reverted") issues.push(`Transaction ${t.hash.slice(0, 10)}… (${t.label}) reverted on chain.`);
  return issues.slice(0, 10);
}

// ---------------------------------------------------------------- Approval Reminder
export type Nudge = { req: Req; kind: "waiting" | "release"; minutes: number };
/** Requests that have waited long enough to be nudged (the caller limits how often). */
export function staleRequests(requests: Req[], afterMin: number, now = Date.now()): Nudge[] {
  const out: Nudge[] = [];
  for (const r of requests) {
    if (r.status !== "PENDING") continue;
    if (r.releaseAt) {
      if (new Date(r.releaseAt).getTime() <= now) out.push({ req: r, kind: "release", minutes: ageMin(r.releaseAt, now) });
    } else if (ageMin(r.createdAt, now) >= afterMin) out.push({ req: r, kind: "waiting", minutes: ageMin(r.createdAt, now) });
  }
  return out;
}
export const nudgeText = (n: Nudge, tags: string) =>
  n.kind === "release"
    ? `${tags} ⏰ The veto window for ${n.req.amount ?? n.req.fn}${n.req.supplier ? ` → ${n.req.supplier}` : ""} ended ${human(n.minutes)} ago. The owner can release it now.`
    : `${tags} ⏰ Still waiting for a decision: ${n.req.amount ?? n.req.fn}${n.req.supplier ? ` → ${n.req.supplier}` : ""}, asked ${human(n.minutes)} ago.`;

// ---------------------------------------------------------------- Circuit Breaker
export function refusalBurst(activity: Act[], now = Date.now(), windowMin = 10, limit = 5): Act[] {
  return activity.filter((a) => a.tone === "refused" && now - new Date(a.at).getTime() <= windowMin * 60_000).length >= limit
    ? activity.filter((a) => a.tone === "refused" && now - new Date(a.at).getTime() <= windowMin * 60_000)
    : [];
}

// ---------------------------------------------------------------- Treasury Reporter
export function buildReport(o: any, f: { name: string; requests: Req[]; transactions: Tx[]; activity: Act[] }, bills: Bill[], warnings: string[], now = new Date()): string {
  const t = now.getTime();
  const day = 24 * 3600_000;
  const recent = f.requests.filter((r) => t - new Date(r.createdAt).getTime() <= day);
  const done = recent.filter((r) => r.status === "COMPLETED" && OUTGOING.has(r.fn));
  const spent = new Map<string, number>();
  for (const r of done) spent.set(TOKEN_OF(r), (spent.get(TOKEN_OF(r)) ?? 0) + AMT(r));
  const pending = f.requests.filter((r) => r.status === "PENDING");
  const refused = f.activity.filter((a) => a.tone === "refused" && t - new Date(a.at).getTime() <= day).length;
  const upcoming = bills.filter((b) => b.day >= now.getUTCDate() && b.day - now.getUTCDate() <= 7);

  const lines = [
    `📊 *Daily treasury report · ${f.name} · ${now.toISOString().slice(0, 10)}*${o?.paused ? "  ⛔ *PAUSED*" : ""}`,
    `*Balances:* ${(o?.tokens ?? []).map((x: any) => `${x.balance} ${x.token}`).join(" · ") || "unknown (owner not linked yet)"}`,
    `*Last 24 hours:* ${done.length} completed${spent.size ? ` (${[...spent].map(([k, v]) => money(v, k)).join(", ")})` : ""} · ${recent.length - done.length} other requests · ${refused} refused attempt${refused === 1 ? "" : "s"}`,
    `*Waiting for a decision:* ${pending.length ? pending.slice(0, 5).map((r) => `${r.amount ?? r.fn}${r.supplier ? ` → ${r.supplier}` : ""} (${human(ageMin(r.createdAt, t))})`).join("; ") + (pending.length > 5 ? `; +${pending.length - 5} more` : "") : "nothing"}`,
  ];
  if (upcoming.length) lines.push(`*Bills due in the next 7 days:* ${upcoming.map((b) => `${b.supplier} ${b.amount} ${b.token} (day ${b.day})`).join("; ")}`);
  lines.push(warnings.length ? `*Needs attention:*\n${warnings.map((w) => `• ${w}`).join("\n")}` : "✅ *Nothing needs attention.*");
  return lines.join("\n");
}
