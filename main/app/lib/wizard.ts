// The wizard's BusinessConfig → the backend's PortalConfig (services/orchestrator/src/portal.ts), plus the
// problems the backend would refuse, so the Review step can say them before anything is signed.
import { POLICIES, type BusinessConfig, type Member } from "./treasury-data";

const STAFF = new Set(["REQUESTER", "FAST_APPROVER", "VETOER", "GUARDIAN"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;

export function toPortalConfig(c: BusinessConfig) {
  const people = c.roles.filter((m) => !m.roles.includes("OWNER") && m.kind !== "agent");
  const members = people.map((m) => ({ name: m.name.trim(), email: (m.email ?? "").trim().toLowerCase(), roles: m.roles.filter((r) => STAFF.has(r)) }));
  const config = {
    name: c.name.trim(),
    slug: c.slug,
    timeLockSec: c.timeLockSec,
    tokens: Object.fromEntries(Object.entries(c.tokens).map(([t, p]) => [t, { ...p, token: undefined }])),
    suppliers: c.suppliers.map((s) => ({ name: s.name.trim(), address: s.address.trim(), autoPay: s.autoPay, ...(s.autoPay ? { monthlyCap: s.monthlyCap ?? 0, token: s.token ?? "USDC" } : {}) })),
    autoPayEnabled: c.autoPayEnabled,
    pools: c.pools,
    maxSlippageBps: c.maxSlippageBps,
    maxAgentSwapsPerDay: c.maxAgentSwapsPerDay,
    members,
    agents: c.agents.map((a) => ({ name: a.name.trim(), type: a.type, canRequest: a.canRequest, canAutoPay: a.canAutoPay, canSwap: a.canSwap })),
    ...(c.recovery && (EMAIL.test(c.recovery) || ADDR.test(c.recovery)) ? { recovery: EMAIL.test(c.recovery) ? c.recovery.toLowerCase() : c.recovery } : {}),
    broadcaster: c.broadcaster ?? "notslack",
  };

  const problems: string[] = [];
  if (!config.name) problems.push("name the business");
  if (!/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(config.slug)) problems.push("pick a slug (3-32 chars, a-z 0-9 -)");
  for (const m of members) {
    if (!m.name) problems.push("a team member has no name");
    if (!EMAIL.test(m.email)) problems.push(`${m.name || "a member"} needs an email`);
  }
  if (new Set(members.map((m) => m.email)).size !== members.length) problems.push("an email is listed twice");
  if (!members.some((m) => m.roles.includes("REQUESTER"))) problems.push("add a requester");
  if (!members.some((m) => m.roles.includes("FAST_APPROVER"))) problems.push("add an approver");
  if (!members.some((m) => m.roles.includes("GUARDIAN")) && !config.agents.some((a) => a.type === "watchdog")) problems.push("add a guardian or the Risk Agent");
  for (const s of config.suppliers) {
    if (!s.name) problems.push("a supplier has no name");
    if (!/^0x[0-9a-fA-F]{40}$/.test(s.address)) problems.push(`${s.name || "a supplier"} needs a full 0x address`);
    if (s.autoPay && !(Number(s.monthlyCap) > 0)) problems.push(`${s.name}: auto-pay needs a monthly cap`);
  }
  if (c.recovery && !ADDR.test(c.recovery) && !members.some((m) => m.email === c.recovery.toLowerCase()))
    problems.push("recovery: pick a team member or paste a full 0x address");
  if (new Set(config.agents.map((a) => a.name)).size !== config.agents.length) problems.push("two agents share a name");
  return { config, problems };
}

/** A blank wizard for a new business: §7.1 default limits, two agents, the signed-in owner as admin. */
export function blankConfig(ownerEmail?: string | null): BusinessConfig {
  const you: Member[] = [];
  return {
    name: "",
    slug: "",
    recovery: "",
    broadcaster: "notslack",
    admin: ownerEmail ? `You (${ownerEmail})` : "You (owner)",
    timeLockSec: 86_400,
    guardians: [],
    tokens: structuredClone(POLICIES),
    suppliers: [],
    autoPayEnabled: true,
    pools: {
      "ETH / USDC": { staff: true, agent: true },
      "ETH / OpenUSD": { staff: true, agent: true },
      "USDC / OpenUSD": { staff: true, agent: true },
    },
    maxSlippageBps: 50,
    maxAgentSwapsPerDay: 10,
    slackChannel: "#finance-approvals",
    roles: you,
    agents: [
      { name: "Invoice Bot", type: "worker", hosted: false, canRequest: true, canAutoPay: true, canSwap: true },
      { name: "Risk Agent", type: "watchdog", hosted: true, canRequest: false, canAutoPay: false, canSwap: false },
    ],
  };
}
