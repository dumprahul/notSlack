/**
 * agents/catalog.ts — the agents every notSlack workspace gets.
 *
 * Two kinds:
 *   onchain  the agents the portal creates in EVERY onboarding (a Privy wallet + an API key each): Invoice Bot and
 *            Risk Agent. They act through the vault with their own key, so they need that key in .env.
 *   app      agents that need no wallet: they only read the treasury and talk. They run in the Slack app and are
 *            on for every connected workspace from the first minute.
 * The Circuit Breaker and Recurring Bills reuse the on-chain agents' keys (Risk Agent's guardian role can pause;
 * Invoice Bot's auto-pay pays the bills), so they list those keys as `needs`.
 */
export type AgentId = "invoice" | "bills" | "risk" | "breaker" | "reporter" | "reminder" | "forecaster" | "reconciler";

export type AgentDef = {
  id: AgentId;
  name: string;
  emoji: string;       // Slack emoji code, used as the agent's avatar when it posts
  kind: "onchain" | "app";
  role: "worker" | "watchdog" | "reporter";
  does: string;        // one plain sentence for the roster
  when: string;        // when it runs
  where: string;       // where its output appears
  needs?: "INVOICE_BOT_KEY" | "RISK_AGENT_KEY"; // the API key it needs to act (alerts and reports need none)
  alertsWithoutKey?: boolean;                   // still useful without its key (flags only)
};

export const AGENTS: AgentDef[] = [
  { id: "invoice", name: "Invoice Bot", emoji: ":receipt:", kind: "onchain", role: "worker", needs: "INVOICE_BOT_KEY",
    does: "Reads a pasted invoice and pays it: auto-pay when small and eligible, otherwise sent to an approver.",
    when: "On request: `/notslack invoice …`, @mention or DM", where: "the thread you asked in, as Invoice Bot" },
  { id: "bills", name: "Recurring Bills", emoji: ":repeat:", kind: "app", role: "worker", needs: "INVOICE_BOT_KEY",
    does: "Pays monthly bills (rent, hosting, SaaS) on their due day, through Invoice Bot's auto-pay or an approval.",
    when: "Daily check; set bills with `/notslack bill add`", where: "#ns-agents" },
  { id: "risk", name: "Risk Agent", emoji: ":shield:", kind: "onchain", role: "watchdog", needs: "RISK_AGENT_KEY", alertsWithoutKey: true,
    does: "Flags supplier changes, large payments, unpauses and request bursts; can veto a high-risk time-locked request.",
    when: "Every feed update (about 20 s)", where: "#ns-alerts, tagging the owner and guardians" },
  { id: "breaker", name: "Circuit Breaker", emoji: ":rotating_light:", kind: "app", role: "watchdog", needs: "RISK_AGENT_KEY", alertsWithoutKey: true,
    does: "Watches for a burst of refused attempts (5 in 10 minutes) and alerts; can pause the treasury if you enable it.",
    when: "Every feed update", where: "#ns-alerts" },
  { id: "reporter", name: "Treasury Reporter", emoji: ":bar_chart:", kind: "app", role: "reporter",
    does: "Posts a daily summary: balances, the last 24 hours, what is pending, bills coming up and any warnings.",
    when: "Daily at 09:00 UTC (REPORT_HOUR_UTC), or `/notslack report`", where: "#ns-treasury" },
  { id: "reminder", name: "Approval Reminder", emoji: ":bell:", kind: "app", role: "reporter",
    does: "Nudges the right people when a request has waited too long, and the owner when a time lock has ended.",
    when: "Every feed update; after 30 min (REMINDER_AFTER_MIN), at most 3 times", where: "the request's thread in #ns-approvals" },
  { id: "forecaster", name: "Cash-flow Forecaster", emoji: ":crystal_ball:", kind: "app", role: "reporter",
    does: "Warns when pending requests and upcoming bills would use up a token's balance.",
    when: "Daily with the report", where: "#ns-alerts" },
  { id: "reconciler", name: "Reconciler", emoji: ":mag:", kind: "app", role: "reporter",
    does: "Checks that completed payments have a matching on-chain transaction, and that nothing is stuck or reverted.",
    when: "Daily with the report", where: "#ns-alerts" },
];

export const agentById = (id: string) => AGENTS.find((a) => a.id === id || a.name.toLowerCase() === id.toLowerCase());
