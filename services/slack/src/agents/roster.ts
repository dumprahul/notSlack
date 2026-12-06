/**
 * agents/roster.ts — "who is on your team": every agent, what it does, where it speaks, and whether it is running.
 * Posted to #ns-agents when the workspace connects, and shown by `/notslack agents`.
 */
import { AGENTS, type AgentDef } from "./catalog.js";
import { lastRun, statusOf, type Status } from "./registry.js";
import { getChannel } from "../store.js";

const ICON: Record<Status, string> = { active: "🟢", "flags-only": "🟡", "needs-key": "🔑", off: "⏸" };
const LABEL: Record<Status, (a: AgentDef) => string> = {
  active: () => "active",
  "flags-only": (a) => `flags only (add \`${a.needs}\` so it can act)`,
  "needs-key": (a) => `needs \`${a.needs}\` in .env (portal → Team → ${a.id === "bills" ? "Invoice Bot" : a.name} → New API key)`,
  off: () => "switched off",
};

function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? "just now" : m < 90 ? `${m} min ago` : m < 2160 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

export function rosterBlocks(teamId: string, extraAgents: string[] = []): any[] {
  const blocks: any[] = [
    { type: "header", text: { type: "plain_text", text: "🤖 Your notSlack agents", emoji: true } },
    { type: "context", elements: [{ type: "mrkdwn", text: "Each agent posts under its own name. Agents never hold keys of their own here: the on-chain ones act with their portal API key, inside the vault's caps." }] },
  ];
  for (const a of AGENTS) {
    const st = statusOf(teamId, a);
    const run = lastRun(teamId, a.id);
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          `${a.emoji} *${a.name}* · ${a.role} · ${a.kind === "onchain" ? "on-chain agent" : "Slack agent"}\n${a.does}\n` +
          `${ICON[st]} ${LABEL[st](a)}  ·  _${a.when}_  ·  posts in ${a.where}` +
          (run ? `\n_Last: ${run.note} (${ago(run.at)})_` : ""),
      },
    });
  }
  if (extraAgents.length) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `Also in the portal: ${extraAgents.join(", ")} (custom agents you added; they run outside this app).` }] });
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "`/notslack agents` to see this · owner: `/notslack agents off|on <name>` · `/notslack report` for a report now · `/notslack bill add <supplier> <amount> <token> <day>`" }] });
  return blocks;
}

export async function postRoster(client: any, teamId: string, extraAgents: string[] = []) {
  const channel = getChannel(teamId, "ns-agents");
  if (!channel) return;
  await client.chat.postMessage({ channel, text: "Your notSlack agents", blocks: rosterBlocks(teamId, extraAgents) });
}
