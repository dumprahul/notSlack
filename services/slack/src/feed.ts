/**
 * feed.ts — the backend → Slack feed.
 *
 * Every FEED_INTERVAL_MS the app asks the backend for each connected workspace's requests, transactions,
 * activity and team (POST /slack/feed) and shows what is new:
 *
 *   requests     → a card in #ns-approvals (also for requests made in the portal or by agents), edited in place
 *                  as the status moves; a one-liner in #ns-treasury when a payment or swap completes
 *   transactions → #ns-transactions
 *   activity     → #ns-activity; refusals and pauses also #ns-alerts; agent actions also #ns-agents (as the agent);
 *                  supplier / settings changes also #ns-suppliers / #ns-settings
 *   team         → #ns-team (joins, role changes, revokes); channel access is re-synced
 *
 * What was already posted is remembered in SQLite (feed_seen), so polling never double-posts and a restart
 * picks up where it left off. The first poll of a workspace only posts the last few items and any open requests.
 */
import { WebClient } from "@slack/web-api";
import { nsSlack } from "./notslack.js";
import {
  getChannel,
  getInstallation,
  getKv,
  getMessage,
  hasSeenAny,
  installedTeams,
  markSeen,
  pruneSeen,
  saveMessage,
  setKv,
  setMessageStatus,
  type Purpose,
} from "./store.js";
import { buildApprovalCard, TERMINAL } from "./cards/approval.js";
import { cardFromView, type RequestView } from "./cards/fromRequest.js";
import { syncPeople } from "./slack/provision.js";
import { pingApprovers } from "./notify.js";
import { runAgentsOnFeed } from "./agents/run.js";

export type Req = RequestView & { createdAt: string };
export type Tx = { hash: string; at: string; tag: string; label: string; status: string; requestId: string | null; fromName: string | null; toName: string | null };
export type Act = { at: string; actor: string; action: string; source: string; text: string; tone: "ok" | "refused" | "pending" | "info"; requestId?: string };
export type Member = { kind: "member" | "agent"; id: string; name: string; email: string | null; roles: string[]; status: string };
export type Feed = { businessId: string; slug: string; name: string; requests: Req[]; transactions: Tx[]; activity: Act[]; team: { members: Member[] } };

const EXPLORER = "https://sepolia.basescan.org";
const BACKFILL = 5;
const MIN_AGE_MS = 10_000; // let the command that created a request post its own card first

const clients = new Map<string, WebClient>();
function clientFor(teamId: string): WebClient | undefined {
  const token = getInstallation(teamId)?.botToken ?? process.env.SLACK_BOT_TOKEN;
  if (!token) return undefined;
  const cached = clients.get(`${teamId}:${token}`);
  if (cached) return cached;
  const c = new WebClient(token);
  clients.set(`${teamId}:${token}`, c);
  return c;
}

const TONE: Record<Act["tone"], string> = { ok: "✅", refused: "⚠️", pending: "⏳", info: "•" };
const short = (h: string) => `${h.slice(0, 8)}…`;
const txLine = (t: Tx) => {
  const st = t.status === "success" ? "✅" : t.status === "reverted" ? "❌" : "⏳";
  return `${st} \`${t.tag}\` ${t.label} · <${EXPLORER}/tx/${t.hash}|${short(t.hash)} ↗>`;
};

function channelsForActivity(a: Act, agentNames: Set<string>): Purpose[] {
  const out: Purpose[] = ["ns-activity"];
  if (a.tone === "refused" || /^pause|\.pause|timelock\.shorten/.test(a.action)) out.push("ns-alerts");
  if (agentNames.has(a.actor)) out.push("ns-agents");
  const fn = /^(?:owner\.request\.)?([A-Za-z]+?)(?:\.requested)?$/.exec(a.action)?.[1] ?? "";
  if (fn === "setRecipient") out.push("ns-suppliers");
  if (["setTokenPolicy", "setSwapParams", "setAutoPay", "setPool", "setTimeLock", "unpause"].includes(fn) || a.action.startsWith("timelock.")) out.push("ns-settings");
  return out;
}

async function say(c: WebClient, teamId: string, purpose: Purpose, text: string, opts: { as?: string } = {}) {
  const channel = getChannel(teamId, purpose);
  if (!channel) return;
  try {
    await c.chat.postMessage({
      channel,
      text,
      unfurl_links: false,
      ...(opts.as ? { username: opts.as, icon_emoji: ":robot_face:" } : {}),
    });
  } catch (e: any) {
    console.warn(`post to #${purpose} failed:`, e?.data?.error ?? e?.message);
  }
}

async function syncRequests(c: WebClient, teamId: string, feed: Feed, first: boolean) {
  const txByRequest = new Map<string, string>();
  for (const t of [...feed.transactions].reverse()) if (t.requestId && t.status === "success") txByRequest.set(t.requestId, t.hash);
  const approvals = getChannel(teamId, "ns-approvals");
  if (!approvals) return;

  for (const r of [...feed.requests].reverse()) {
    const stored = getMessage(r.id);
    const age = Date.now() - new Date(r.createdAt).getTime();
    const txHash = txByRequest.get(r.id);

    if (!stored) {
      if (age < MIN_AGE_MS) continue;
      if (first && TERMINAL.has(r.status)) { markSeen(teamId, "req-old", r.id); continue; } // history: not worth a card
      if (markSeen(teamId, "req-old", r.id) && TERMINAL.has(r.status)) continue; // skipped earlier as history
      try {
        const posted = await c.chat.postMessage({
          channel: approvals,
          text: `${r.fn} request ${r.amount ?? ""}`.trim(),
          blocks: buildApprovalCard(cardFromView(r, { txHash })),
        });
        if (posted.ts) {
          saveMessage(r.id, teamId, approvals, posted.ts, r.status);
          await pingApprovers(c, teamId, approvals, posted.ts, r);
        }
      } catch (e: any) {
        console.warn("post card failed:", e?.data?.error ?? e?.message);
      }
      continue;
    }

    if (stored.status !== r.status) {
      try {
        await c.chat.update({
          channel: stored.channelId,
          ts: stored.ts,
          text: `${r.fn} request ${r.amount ?? ""} — ${r.status}`.trim(),
          blocks: buildApprovalCard(cardFromView(r, { txHash })),
        });
        setMessageStatus(r.id, r.status);
        await pingApprovers(c, teamId, stored.channelId, stored.ts, r);
      } catch (e: any) {
        console.warn("update card failed:", e?.data?.error ?? e?.message);
      }
      if (r.status === "COMPLETED" && /pay|swap/i.test(r.fn) && !markSeen(teamId, "done", r.id)) {
        const what = r.supplier ? `${r.amount} → ${r.supplier}` : `${r.amount ?? ""}${r.tokenOut ? ` → ${r.tokenOut}` : ""}`;
        await say(c, teamId, "ns-treasury", `✅ ${r.fn} completed: ${what}${txHash ? ` · <${EXPLORER}/tx/${txHash}|Basescan ↗>` : ""}`);
      }
      if (r.status === "FAILED" || r.status === "ERROR") await say(c, teamId, "ns-alerts", `❌ ${r.fn} \`${r.id.slice(0, 8)}…\` ${r.status.toLowerCase()}${r.error ? `: ${r.error}` : ""}`);
    }
  }
}

async function syncTransactions(c: WebClient, teamId: string, feed: Feed, first: boolean) {
  const ordered = [...feed.transactions].reverse(); // oldest first
  const fresh: Tx[] = [];
  ordered.forEach((t, i) => {
    const seen = markSeen(teamId, "tx", `${t.hash}:${t.status}`);
    if (seen) return;
    if (first && i < ordered.length - BACKFILL) return; // history beyond the backfill: mark only
    fresh.push(t);
  });
  for (let i = 0; i < fresh.length; i += 10) await say(c, teamId, "ns-transactions", fresh.slice(i, i + 10).map(txLine).join("\n"));
}

async function syncActivity(c: WebClient, teamId: string, feed: Feed, first: boolean) {
  const agentNames = new Set(feed.team.members.filter((m) => m.kind === "agent").map((m) => m.name));
  const ordered = [...feed.activity].reverse();
  let i = 0;
  for (const a of ordered) {
    const seen = markSeen(teamId, "act", `${a.at}|${a.actor}|${a.action}|${a.requestId ?? ""}`);
    const idx = i++;
    if (seen) continue;
    if (first && idx < ordered.length - BACKFILL) continue;
    const line = `${TONE[a.tone]} ${a.text}`;
    for (const purpose of channelsForActivity(a, agentNames)) {
      await say(c, teamId, purpose, purpose === "ns-alerts" && /^pause|\.pause/.test(a.action) ? `<!here> ${line}` : line, {
        as: purpose === "ns-agents" ? a.actor : undefined,
      });
    }
  }
}

async function syncTeam(c: WebClient, teamId: string, feed: Feed) {
  const snap = Object.fromEntries(feed.team.members.map((m) => [m.id, { name: m.name, kind: m.kind, roles: [...m.roles].sort().join(","), status: m.status }]));
  const prevRaw = getKv(teamId, "team");
  setKv(teamId, "team", JSON.stringify(snap));
  if (!prevRaw) return false;
  const prev = JSON.parse(prevRaw) as typeof snap;
  const lines: string[] = [];
  for (const [id, m] of Object.entries(snap)) {
    const p = prev[id];
    const who = m.kind === "agent" ? `🤖 agent *${m.name}*` : `*${m.name}*`;
    if (!p) lines.push(`➕ ${who} was added${m.roles ? ` (${m.roles.replace(/,/g, ", ")})` : ""}`);
    else if (p.status !== m.status) lines.push(m.status === "revoked" ? `🚫 ${who} was revoked` : `♻️ ${who} is active again`);
    else if (p.roles !== m.roles) lines.push(`🔁 ${who}: roles ${p.roles || "none"} → ${m.roles || "none"}`);
  }
  if (lines.length === 0) return false;
  await say(c, teamId, "ns-team", lines.join("\n"));
  const agentLines = lines.filter((l) => l.includes("🤖"));
  if (agentLines.length) await say(c, teamId, "ns-agents", agentLines.join("\n"));
  return true;
}

let busy = false;
export async function pollTeam(teamId: string) {
  const c = clientFor(teamId);
  if (!c) return;
  let feed: Feed;
  try {
    feed = await nsSlack<Feed>("feed", { teamId });
  } catch (e: any) {
    if (e?.code !== "NoBusiness") console.warn(`feed ${teamId}:`, e?.message ?? e);
    return;
  }
  const first = !hasSeenAny(teamId, "bootstrap");
  try {
    await syncRequests(c, teamId, feed, first);
    await runAgentsOnFeed(c, teamId, feed).catch((e) => console.warn("agents:", e?.message ?? e));
    await syncTransactions(c, teamId, feed, first);
    await syncActivity(c, teamId, feed, first);
    const changed = await syncTeam(c, teamId, feed);
    if (changed) await syncPeople(c, teamId).catch((e) => console.warn("syncPeople:", e?.message ?? e));
  } finally {
    if (first) markSeen(teamId, "bootstrap", "1");
  }
}

/** Start polling every connected workspace. Safe to call once at boot. */
export function startFeed(intervalMs = Number(process.env.FEED_INTERVAL_MS) || 20_000) {
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const teamId of installedTeams()) await pollTeam(teamId);
    } catch (e) {
      console.error("feed tick failed:", e);
    } finally {
      busy = false;
    }
  };
  setInterval(tick, intervalMs);
  setInterval(() => pruneSeen(), 6 * 3600_000);
  void tick();
}
