/**
 * notify.ts — tag the right people when a request needs a decision.
 *
 * When a request reaches PENDING (made in Slack, the portal, or by an agent), the app replies in the card's thread
 * with @mentions, which is what actually pings people (edits to the card itself never do):
 *
 *   normal payment / swap   → the owner and the finance approvers (FAST_APPROVER); guardians if neither is linked
 *   time-locked (large pay, owner changes) → the owner (releases it) and the vetoers and guardians (can stop it)
 *
 * The person who asked is never tagged. Only people who are active and linked to a Slack user are tagged. Each
 * request is announced once (feed_seen), so polling never pings twice.
 */
import { nsSlack } from "./notslack.js";
import { markSeen } from "./store.js";
import type { Person } from "./slack/provision.js";
import type { RequestView } from "./cards/fromRequest.js";

const hasRole = (p: Person, ...r: string[]) => p.roles.some((x) => r.includes(x));
const isTimeLocked = (v: RequestView) => Boolean(v.releaseAt) || v.fn === "payLarge";

/** Slack user ids to tag for this request (pure, so it can be tested). */
export function whoToTag(people: Person[], v: RequestView): { users: string[]; role: "approve" | "veto-or-release" } {
  const live = people.filter((p) => p.kind !== "agent" && p.status === "active" && p.slackUserId && p.name.toLowerCase() !== (v.requester ?? "").toLowerCase());
  const ids = (list: Person[]) => [...new Set(list.map((p) => p.slackUserId!))];
  if (isTimeLocked(v)) {
    return { users: ids(live.filter((p) => hasRole(p, "OWNER", "VETOER", "GUARDIAN"))), role: "veto-or-release" };
  }
  // the owner is always kept in the loop; finance approvers are tagged with them
  const approvers = live.filter((p) => hasRole(p, "FAST_APPROVER", "OWNER"));
  return { users: ids(approvers.length ? approvers : live.filter((p) => hasRole(p, "GUARDIAN"))), role: "approve" };
}

export function pingText(v: RequestView, users: string[], role: "approve" | "veto-or-release"): string {
  const tags = users.map((u) => `<@${u}>`).join(" ");
  const what = [v.amount, v.supplier ? `→ ${v.supplier}` : "", v.requester ? `(from ${v.requester})` : ""].filter(Boolean).join(" ");
  const kind = v.fn === "payLarge" ? "Large payment" : v.fn.startsWith("agent") ? "Agent request" : "Request";
  if (role === "approve") return `${tags} ${kind} ${what} needs your approval.`;
  const until = v.releaseAt ? new Date(v.releaseAt).toLocaleString() : "the end of the window";
  return `${tags} ${kind} ${what} is time-locked. Vetoers and guardians can veto until ${until}; the owner can release it after.`;
}

let cache: { teamId: string; at: number; people: Person[] } | undefined;
async function peopleOf(teamId: string): Promise<Person[]> {
  if (cache && cache.teamId === teamId && Date.now() - cache.at < 60_000) return cache.people;
  const r = await nsSlack<{ people: Person[] }>("people", { teamId });
  cache = { teamId, at: Date.now(), people: r.people };
  return r.people;
}

/** Reply in the card's thread, tagging whoever must act. Does nothing unless the request is PENDING, and only once. */
export async function pingApprovers(client: any, teamId: string, channel: string, threadTs: string, v: RequestView): Promise<void> {
  if (v.status !== "PENDING") return;
  if (markSeen(teamId, "ping", v.id)) return;
  try {
    const { users, role } = whoToTag(await peopleOf(teamId), v);
    if (users.length === 0) return;
    await client.chat.postMessage({ channel, thread_ts: threadTs, text: pingText(v, users, role), unfurl_links: false });
  } catch (e: any) {
    console.warn("ping failed:", e?.data?.error ?? e?.message ?? e);
  }
}

/** Slack user ids of the owner (for "this needs the owner" messages). */
export async function ownerIds(teamId: string): Promise<string[]> {
  const people = await peopleOf(teamId);
  return people.filter((p) => p.status === "active" && p.slackUserId && p.roles.includes("OWNER")).map((p) => p.slackUserId!);
}

/** Slack user ids of active, linked people holding any of these roles. */
export async function idsWithRoles(teamId: string, ...roles: string[]): Promise<string[]> {
  const people = await peopleOf(teamId);
  return [...new Set(people.filter((p) => p.kind !== "agent" && p.status === "active" && p.slackUserId && p.roles.some((r) => roles.includes(r))).map((p) => p.slackUserId!))];
}
