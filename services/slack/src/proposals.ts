/**
 * proposals.ts — "a member asks, the owner decides".
 *
 * Some changes only the owner can make (add or remove a supplier, unpause): the owner's wallet has to sign them.
 * A requester can still *ask*: the app posts the proposal in #ns-approvals, tags the owner, and the owner approves
 * it with a click. Approval runs the change as the owner (through the backend, which signs with the owner's wallet
 * and puts it into the usual time lock and veto window). Declining just closes it. Nothing happens on chain
 * until the owner approves, so a proposal needs no Confirm step from the requester.
 */
import { randomUUID } from "node:crypto";
import { getChannel, getKv, setKv, takeKv } from "./store.js";
import { ownerIds } from "./notify.js";
import { summarize } from "./agent/dispatch.js";

/** Tools whose execution needs the owner. */
export const OWNER_ONLY = new Set(["addSupplier", "removeSupplier", "unpause"]);
export const PROPOSAL_TTL_MS = 24 * 3600_000;

export type Proposal = { id: string; tool: string; input: Record<string, any>; by: string; createdAt: number; channelId: string };

const key = (id: string) => `proposal:${id}`;
export const loadProposal = (teamId: string, id: string): Proposal | null => {
  const raw = getKv(teamId, key(id));
  return raw ? (JSON.parse(raw) as Proposal) : null;
};
export const takeProposal = (teamId: string, id: string): Proposal | null => {
  const raw = takeKv(teamId, key(id));
  return raw ? (JSON.parse(raw) as Proposal) : null;
};
export const expired = (p: Proposal) => Date.now() - p.createdAt > PROPOSAL_TTL_MS;

export function proposalBlocks(p: Proposal, state: { by?: string; text?: string } = {}): any[] {
  const head = { type: "section", text: { type: "mrkdwn", text: `📝 *Proposal from <@${p.by}>*\n${summarize(p.tool, p.input)}` } };
  if (state.text) return [head, { type: "context", elements: [{ type: "mrkdwn", text: state.text }] }];
  return [
    head,
    {
      type: "actions",
      elements: [
        { type: "button", text: { type: "plain_text", text: "✅ Approve & submit", emoji: true }, style: "primary", action_id: "ns_prop_approve", value: p.id },
        { type: "button", text: { type: "plain_text", text: "✖ Decline", emoji: true }, action_id: "ns_prop_decline", value: p.id },
      ],
    },
    { type: "context", elements: [{ type: "mrkdwn", text: "Only the owner can approve this. Approving submits it on chain through the time lock; the team can still veto." }] },
  ];
}

/** Post the proposal in #ns-approvals (falls back to `fallbackChannel`) and tag the owner in its thread. */
export async function postProposal(client: any, teamId: string, by: string, tool: string, input: Record<string, any>, fallbackChannel: string): Promise<{ ok: boolean; channel: string }> {
  const channel = getChannel(teamId, "ns-approvals") ?? fallbackChannel;
  const p: Proposal = { id: randomUUID(), tool, input, by, createdAt: Date.now(), channelId: channel };
  setKv(teamId, key(p.id), JSON.stringify(p));
  const posted = await client.chat.postMessage({ channel, text: `Proposal: ${summarize(tool, input).replace(/[*`]/g, "")}`, blocks: proposalBlocks(p) });
  const owners = await ownerIds(teamId).catch(() => [] as string[]);
  if (posted.ts && owners.length) {
    await client.chat.postMessage({
      channel,
      thread_ts: posted.ts,
      text: `${owners.map((o) => `<@${o}>`).join(" ")} <@${by}> is asking you to approve this. It needs the owner.`,
    });
  }
  return { ok: Boolean(posted.ts), channel };
}
