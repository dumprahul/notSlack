/**
 * roles.ts — who belongs in which channel (slack-integration.md §3).
 *
 * Channel membership is a convenience: the backend enforces what a person may *do* from their on-chain roles.
 * Roles come from the backend: OWNER (the business owner), REQUESTER, FAST_APPROVER, VETOER, GUARDIAN, and VIEWER-like
 * members with none of these.
 */
import { createHash } from "node:crypto";
import type { Purpose } from "./store.js";

export const ALL_CHANNELS: Purpose[] = [
  "ns-approvals",
  "ns-treasury",
  "ns-transactions",
  "ns-suppliers",
  "ns-team",
  "ns-agents",
  "ns-settings",
  "ns-activity",
  "ns-alerts",
];

/** Channels that hold approvals or sensitive controls are private. */
export const PRIVATE_CHANNELS = new Set<Purpose>(["ns-approvals", "ns-team", "ns-settings", "ns-alerts"]);

export const CHANNEL_TOPIC: Record<Purpose, string> = {
  "ns-approvals": "Payment and swap requests: Approve, Reject, Veto. Time-locked changes: Release or Cancel.",
  "ns-treasury": "Balances, completed payments and swaps, pause notices.",
  "ns-transactions": "Every on-chain transaction of the business, tagged.",
  "ns-suppliers": "Supplier changes (24h time lock) and auto-pay caps.",
  "ns-team": "Joins, role changes and revokes.",
  "ns-agents": "What the AI agents requested, paid, swapped and were refused.",
  "ns-settings": "Limit, time-lock and swap-setting changes.",
  "ns-activity": "The full audit feed, including refused attempts.",
  "ns-alerts": "Pauses, vetoes, failures and repeated agent refusals.",
};

const has = (roles: string[], ...any: string[]) => any.some((r) => roles.includes(r));

/** The channels a person with these backend roles is entitled to. */
export function channelsFor(roles: string[]): Purpose[] {
  const admin = has(roles, "OWNER", "GUARDIAN");
  const staff = admin || has(roles, "REQUESTER", "FAST_APPROVER", "VETOER");
  const out: Purpose[] = ["ns-treasury", "ns-transactions", "ns-activity", "ns-suppliers"];
  if (staff) out.push("ns-approvals", "ns-agents");
  if (admin) out.push("ns-team", "ns-settings", "ns-alerts");
  return ALL_CHANNELS.filter((c) => out.includes(c));
}

export const rolesHash = (roles: string[]) => createHash("sha1").update([...roles].sort().join(",")).digest("hex").slice(0, 12);

export const isAdmin = (roles: string[]) => has(roles, "OWNER", "GUARDIAN");
