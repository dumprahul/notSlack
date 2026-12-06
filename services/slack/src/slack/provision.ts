/**
 * slack/provision.ts — connect a workspace, create the #ns-* channels, link people by email, invite by role.
 *
 * Everything here is idempotent: running it again never duplicates a channel and only changes a person's
 * channel access when their roles changed.
 */
import { postRoster } from "../agents/roster.js";
import { nsSlack } from "../notslack.js";
import {
  getChannel,
  getRolesHash,
  saveChannel,
  saveInstallation,
  setRolesHash,
  type Purpose,
} from "../store.js";
import { ALL_CHANNELS, CHANNEL_TOPIC, PRIVATE_CHANNELS, channelsFor, rolesHash } from "../roles.js";

export type Person = {
  kind: "owner" | "member" | "agent";
  id: string;
  name: string;
  email: string | null;
  roles: string[];
  slackUserId: string | null;
  status: "active" | "revoked";
};
export type People = { businessId: string; slug: string; name: string; people: Person[] };

const slackError = (e: any): string => e?.data?.error ?? e?.message ?? String(e);

/** Create the channel, or adopt one that already has the name; make sure the bot is in it. */
export async function ensureChannel(client: any, teamId: string, purpose: Purpose): Promise<string | undefined> {
  const stored = getChannel(teamId, purpose);
  if (stored) return stored;
  let channelId: string | undefined;
  try {
    const created = await client.conversations.create({ name: purpose, is_private: PRIVATE_CHANNELS.has(purpose) });
    channelId = created.channel?.id;
  } catch (e) {
    if (slackError(e) !== "name_taken") {
      console.error(`create #${purpose} failed:`, slackError(e));
      return undefined;
    }
    // adopt the existing channel (public ones are found by name; paginate the whole list)
    let cursor: string | undefined;
    do {
      const page: any = await client.conversations.list({ types: "public_channel,private_channel", exclude_archived: true, limit: 200, cursor });
      const found = (page.channels ?? []).find((c: any) => c.name === purpose);
      if (found) {
        channelId = found.id;
        if (!found.is_member) await client.conversations.join({ channel: found.id }).catch(() => undefined);
        break;
      }
      cursor = page.response_metadata?.next_cursor || undefined;
    } while (cursor);
  }
  if (!channelId) return undefined;
  saveChannel(teamId, purpose, channelId);
  await client.conversations.setTopic({ channel: channelId, topic: CHANNEL_TOPIC[purpose] }).catch(() => undefined);
  return channelId;
}

export async function provisionChannels(client: any, teamId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const purpose of ALL_CHANNELS) {
    const id = await ensureChannel(client, teamId, purpose);
    if (id) out[purpose] = id;
  }
  return out;
}

async function invite(client: any, channel: string, user: string) {
  try {
    await client.conversations.invite({ channel, users: user });
  } catch (e) {
    const err = slackError(e);
    if (!["already_in_channel", "cant_invite_self"].includes(err)) console.warn(`invite ${user} → ${channel}: ${err}`);
  }
}
async function kick(client: any, channel: string, user: string) {
  try {
    await client.conversations.kick({ channel, user });
  } catch (e) {
    const err = slackError(e);
    if (!["not_in_channel", "cant_kick_self", "cant_kick_from_general"].includes(err)) console.warn(`kick ${user} ← ${channel}: ${err}`);
  }
}

/** Put a linked person in the channels their roles entitle them to, and take them out of the others. */
export async function applyAccess(client: any, teamId: string, slackUserId: string, roles: string[], active: boolean) {
  const hash = active ? rolesHash(roles) : "revoked";
  const before = getRolesHash(teamId, slackUserId);
  if (before === hash) return;
  const want = new Set(active ? channelsFor(roles) : []);
  for (const purpose of ALL_CHANNELS) {
    const ch = getChannel(teamId, purpose);
    if (!ch) continue;
    if (want.has(purpose)) await invite(client, ch, slackUserId);
    else if (before !== null) await kick(client, ch, slackUserId); // roles changed or revoked: remove from what they lost
  }
  setRolesHash(teamId, slackUserId, hash);
}

/** Look a person up by email in Slack and link them to their notSlack identity. Returns the Slack user id if linked. */
export async function linkByEmail(client: any, teamId: string, email: string): Promise<string | undefined> {
  let slackUserId: string | undefined;
  try {
    const res = await client.users.lookupByEmail({ email });
    slackUserId = res.user?.id;
  } catch (e) {
    if (slackError(e) !== "users_not_found") console.warn(`lookupByEmail ${email}: ${slackError(e)}`);
    return undefined;
  }
  if (!slackUserId) return undefined;
  const r = await nsSlack<{ linked: unknown }>("link", { teamId, slackUserId, email });
  return r.linked ? slackUserId : undefined;
}

/**
 * Walk every person in the business: link by email if not linked, then sync channel access to their roles.
 * Called on connect, on team_join, and every few minutes (roles change, people are revoked).
 */
export async function syncPeople(client: any, teamId: string): Promise<{ linked: number; waiting: string[]; people: Person[] }> {
  const data = await nsSlack<People>("people", { teamId });
  let linked = 0;
  const waiting: string[] = [];
  for (const p of data.people) {
    if (p.kind === "agent") continue;
    let slackUserId = p.slackUserId;
    if (!slackUserId && p.status === "active" && p.email) slackUserId = (await linkByEmail(client, teamId, p.email)) ?? null;
    if (!slackUserId) {
      if (p.status === "active") waiting.push(p.email ?? p.name);
      continue;
    }
    linked++;
    await applyAccess(client, teamId, slackUserId, p.roles, p.status === "active");
  }
  return { linked, waiting, people: data.people };
}

/** `/notslack connect <code>`: bind the workspace, create channels, link and invite people. */
export async function connectWorkspace(client: any, teamId: string, teamName: string | undefined, code: string, botToken: string, botUserId?: string) {
  const biz = await nsSlack<{ businessId: string; slug: string; name: string }>("bind", { code, teamId, teamName });
  saveInstallation(teamId, botToken, botUserId);
  const channels = await provisionChannels(client, teamId);
  const sync = await syncPeople(client, teamId);
  await postRoster(client, teamId, sync.people.filter((p) => p.kind === "agent" && !/^(invoice bot|risk agent)$/i.test(p.name)).map((p) => p.name)).catch((e) => console.warn("roster post failed:", e?.message ?? e));
  const approvals = channels["ns-approvals"];
  if (approvals) {
    await client.chat.postMessage({
      channel: approvals,
      text: `notSlack is connected to ${biz.name}`,
      blocks: [
        { type: "header", text: { type: "plain_text", text: `✅ notSlack connected: ${biz.name}`, emoji: true } },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text:
              "Payment and swap requests appear here with *Approve / Reject / Veto* buttons. Time-locked changes show a countdown and *Release / Cancel* for the owner.\n" +
              "Try `/notslack overview`, `/notslack pay`, or @mention me and ask in plain English.",
          },
        },
      ],
    }).catch(() => undefined);
  }
  return { biz, channels, ...sync };
}
