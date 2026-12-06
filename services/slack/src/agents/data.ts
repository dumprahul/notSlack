/**
 * agents/data.ts — how the keyless agents read the treasury: as the owner's Slack identity, read-only.
 * (They never write; anything that moves money goes through an on-chain agent's own key or a human.)
 */
import { ns, nsSlack, type Actor } from "../notslack.js";
import type { Person } from "../slack/provision.js";

export const num = (v: unknown) => Number(String(v ?? "").replace(/[^0-9.\-]/g, "")) || 0;

export async function ownerActor(teamId: string): Promise<Actor | null> {
  const { people } = await nsSlack<{ people: Person[] }>("people", { teamId });
  const owner = people.find((p) => p.roles.includes("OWNER") && p.slackUserId);
  return owner ? { kind: "slack", teamId, userId: owner.slackUserId! } : null;
}

/** The live overview, or null if the owner is not linked to Slack yet. */
export async function readOverview(teamId: string): Promise<any | null> {
  const a = await ownerActor(teamId);
  return a ? ns<any>("overview", a).catch(() => null) : null;
}
