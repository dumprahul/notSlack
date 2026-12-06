/**
 * agents/run.ts — runs the agents on every feed update (about every 20 s) for one workspace.
 *
 * Reactive agents (Reminder, Circuit Breaker, Risk Agent) look at the fresh feed each time. Daily agents (Reporter,
 * Forecaster, Reconciler, Recurring Bills) run once per UTC day after REPORT_HOUR_UTC (default 9). Each agent can be
 * switched off per workspace with `/notslack agents off <name>`. Every post uses the agent's own name and avatar.
 */
import { agentCall } from "../notslack.js";
import { getChannel, getKv, getMessage, listBills, markBillRun, markSeen, setKv } from "../store.js";
import { idsWithRoles, whoToTag } from "../notify.js";
import { agentById, type AgentId } from "./catalog.js";
import { dueDaily, isEnabled, recordRun } from "./registry.js";
import { readOverview } from "./data.js";
import { buildReport, forecast, nudgeText, reconcile, refusalBurst, staleRequests } from "./reports.js";
import { payStructured } from "./invoiceBot.js";
import { riskSweep } from "./riskAgent.js";
import { nsSlack } from "../notslack.js";
import type { Feed } from "../feed.js";
import type { Person } from "../slack/provision.js";

const hour = () => Number(process.env.REPORT_HOUR_UTC ?? 9);
const afterMin = () => Number(process.env.REMINDER_AFTER_MIN) || 30;

/** Post as an agent: its own name and avatar, in the channel for that purpose. */
export async function speak(client: any, teamId: string, id: AgentId, purpose: Parameters<typeof getChannel>[1], text: string, opts: { thread?: string; channel?: string } = {}) {
  const a = agentById(id)!;
  const channel = opts.channel ?? getChannel(teamId, purpose);
  if (!channel) return;
  try {
    await client.chat.postMessage({ channel, thread_ts: opts.thread, text, username: a.name, icon_emoji: a.emoji, unfurl_links: false, mrkdwn: true });
  } catch (e: any) {
    console.warn(`${a.name} post failed:`, e?.data?.error ?? e?.message);
  }
}

const safe = async (name: string, fn: () => Promise<void>) => fn().catch((e) => console.warn(`${name} failed:`, e?.message ?? e));

export async function runAgentsOnFeed(client: any, teamId: string, feed: Feed): Promise<void> {
  const on = (id: AgentId) => isEnabled(teamId, id);

  if (on("risk")) await safe("risk", () => riskSweep(client, teamId, feed.requests));
  if (on("reminder")) await safe("reminder", () => reminders(client, teamId, feed));
  if (on("breaker")) await safe("breaker", () => breaker(client, teamId, feed));

  const wantReport = on("reporter") && dueDaily(teamId, "reporter", hour());
  const wantForecast = on("forecaster") && dueDaily(teamId, "forecaster", hour());
  const wantRecon = on("reconciler") && dueDaily(teamId, "reconciler", hour());
  const wantBills = on("bills") && dueDaily(teamId, "bills", hour());
  if (wantReport || wantForecast || wantRecon || wantBills) {
    const o = await readOverview(teamId);
    const bills = listBills(teamId);
    const warnings = o ? forecast(o, feed.requests, bills) : [];
    const issues = reconcile(feed.requests, feed.transactions);
    if (wantForecast && warnings.length) await safe("forecaster", async () => { await speak(client, teamId, "forecaster", "ns-alerts", `*Cash-flow warning*\n${warnings.join("\n")}`); recordRun(teamId, "forecaster", `${warnings.length} warning(s)`); });
    else if (wantForecast) recordRun(teamId, "forecaster", "no warnings");
    if (wantRecon && issues.length) await safe("reconciler", async () => { await speak(client, teamId, "reconciler", "ns-alerts", `*Reconciliation found ${issues.length} thing${issues.length === 1 ? "" : "s"} to check*\n${issues.map((i) => `• ${i}`).join("\n")}`); recordRun(teamId, "reconciler", `${issues.length} issue(s)`); });
    else if (wantRecon) recordRun(teamId, "reconciler", "all reconciled");
    if (wantReport) await safe("reporter", () => postReport(client, teamId, feed, o, [...(on("forecaster") ? warnings : []), ...(on("reconciler") ? issues : [])]));
    if (wantBills) await safe("bills", () => runBills(client, teamId));
  }
}

/** The daily report (also used by `/notslack report`). */
export async function postReport(client: any, teamId: string, feed: Feed, o: any, warnings: string[]) {
  await speak(client, teamId, "reporter", "ns-treasury", buildReport(o, feed, listBills(teamId), warnings));
  recordRun(teamId, "reporter", "daily report posted");
}
export async function reportNow(client: any, teamId: string) {
  const feed = await nsSlack<Feed>("feed", { teamId });
  const o = await readOverview(teamId);
  const warnings = [...(o ? forecast(o, feed.requests, listBills(teamId)) : []), ...reconcile(feed.requests, feed.transactions)];
  await postReport(client, teamId, feed, o, warnings);
}

async function reminders(client: any, teamId: string, feed: Feed) {
  const people = (await nsSlack<{ people: Person[] }>("people", { teamId })).people;
  for (const n of staleRequests(feed.requests, afterMin())) {
    const stored = getMessage(n.req.id);
    if (!stored) continue;
    const key = `remind:${n.req.id}`;
    const [count, last] = (getKv(teamId, key) ?? "0|0").split("|").map(Number);
    if (count >= 3 || Date.now() - last < 2 * 3600_000) continue;
    const tags = (n.kind === "release" ? people.filter((p) => p.roles.includes("OWNER") && p.slackUserId).map((p) => p.slackUserId!) : whoToTag(people, n.req).users).map((u) => `<@${u}>`).join(" ");
    if (!tags) continue;
    setKv(teamId, key, `${count + 1}|${Date.now()}`);
    await speak(client, teamId, "reminder", "ns-approvals", nudgeText(n, tags), { thread: stored.ts, channel: stored.channelId });
    recordRun(teamId, "reminder", `nudged about ${n.req.id.slice(0, 8)}…`);
  }
}

async function breaker(client: any, teamId: string, feed: Feed) {
  const burst = refusalBurst(feed.activity);
  if (burst.length === 0) return;
  if (markSeen(teamId, "breaker", String(Math.floor(Date.now() / 600_000)))) return;
  const tags = (await idsWithRoles(teamId, "OWNER", "GUARDIAN").catch(() => [] as string[])).map((u) => `<@${u}>`).join(" ");
  let acted = "";
  const key = process.env.RISK_AGENT_KEY;
  if (process.env.CIRCUIT_BREAKER_AUTO_PAUSE === "1" && key) {
    try {
      await agentCall(key, "pause", { reason: `Circuit breaker: ${burst.length} refused attempts in 10 minutes` });
      acted = "\n⛔ *I paused the treasury.* The owner can unpause it from the portal or `/notslack`.";
    } catch (e: any) {
      acted = `\n(I tried to pause it but could not: ${e?.message ?? "error"}.)`;
    }
  }
  await speak(client, teamId, "breaker", "ns-alerts", `🚨 *${burst.length} refused attempts in the last 10 minutes.* Something may be probing the treasury.\n${burst.slice(0, 4).map((a) => `• ${a.text}`).join("\n")}${acted}\n${tags}`.trim());
  recordRun(teamId, "breaker", `${burst.length} refusals${acted ? ", paused" : ""}`);
}

async function runBills(client: any, teamId: string) {
  const now = new Date();
  const ym = now.toISOString().slice(0, 7);
  const key = process.env.INVOICE_BOT_KEY;
  for (const b of listBills(teamId)) {
    if (b.lastRun === ym || now.getUTCDate() < b.day) continue;
    if (!key) {
      await speak(client, teamId, "bills", "ns-agents", `⚠️ Bill *${b.supplier}* (${b.amount} ${b.token}) is due, but Invoice Bot has no API key (\`INVOICE_BOT_KEY\`). Nothing was paid.`);
      continue;
    }
    markBillRun(b.id, ym);
    const r = await payStructured({ supplier: b.supplier, amount: b.amount, token: b.token, invoice: `BILL-${b.id}-${ym.replace("-", "")}`, reason: `Monthly bill ${ym}` }, key);
    await speak(client, teamId, "bills", "ns-agents", `*Monthly bill ${b.supplier}*\n${r.text}`);
    recordRun(teamId, "bills", `${b.supplier}: processed`);
  }
}
