/**
 * main.ts — notSlack Slack Bolt app (Socket Mode)
 *
 * What it does (see architecture/slack-integration.md):
 *   /notslack connect <code>   bind this workspace to a business, create #ns-* channels, link people by email, invite by role
 *   /notslack pay | swap | pause | unpause | overview | requests | transactions | activity | team | limits
 *   /notslack supplier list | add | remove      /notslack timelock <hours>      /notslack sync      /notslack help
 *   approval cards (Approve / Reject / Veto / Release / Cancel), modals, App Home, @mention + DM natural-language agent
 *   feed: requests, transactions, activity and team changes posted to their channels (feed.ts)
 *
 * Identity rule: the actor is always { teamId, userId } from the Slack payload, never from message text.
 * Error rule: a 422 from the backend is an expected refusal → ephemeral reply with its plain-language reason.
 * The app holds no keys: owner actions are signed by the backend with the owner's wallet.
 */

import "dotenv/config";
import { App } from "@slack/bolt";
import { Worker } from "bullmq";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

import { ns, nsSlack, NsError, type Actor } from "./notslack.js";
import {
  getChannel,
  getMessage,
  peekPendingAction,
  prunePendingActions,
  saveMessage,
  savePendingAction,
  takePendingAction,
  installedTeams,
} from "./store.js";
import { richText, line, bullets, txt, emoji } from "./ui/rich.js";
import { buildApprovalCard } from "./cards/approval.js";
import { cardFromView, type RequestView } from "./cards/fromRequest.js";
import { buildOverviewBlocks, type OverviewData } from "./cards/overview.js";
import { buildPayModal, readPaySubmission } from "./modals/pay-modal.js";
import { buildSwapModal, readSwapSubmission } from "./modals/swap-modal.js";
import { buildVetoModal, readVetoSubmission } from "./modals/veto-modal.js";
import { runAgent } from "./agent/runner.js";
import { dispatchTool, summarize } from "./agent/dispatch.js";
import { connectWorkspace, linkByEmail, syncPeople, applyAccess } from "./slack/provision.js";
import { isAdmin } from "./roles.js";
import { pollTeam, startFeed } from "./feed.js";
import { ownerIds } from "./notify.js";
import { runInvoice } from "./agents/invoiceBot.js";
import { AGENTS, agentById } from "./agents/catalog.js";
import { rosterBlocks } from "./agents/roster.js";
import { recordRun, setEnabled } from "./agents/registry.js";
import { reportNow } from "./agents/run.js";
import { addBill, listBills, removeBill } from "./store.js";
import { OWNER_ONLY, expired, loadProposal, postProposal, proposalBlocks, takeProposal } from "./proposals.js";

// ---------------------------------------------------------------------------
// Env
// ---------------------------------------------------------------------------
const { SLACK_BOT_TOKEN, SLACK_APP_TOKEN, SLACK_SIGNING_SECRET, REDIS_URL, ORCHESTRATOR_URL, ORCHESTRATOR_SHARED_SECRET } = process.env;

const missing = Object.entries({ SLACK_BOT_TOKEN, SLACK_APP_TOKEN, SLACK_SIGNING_SECRET, ORCHESTRATOR_URL, ORCHESTRATOR_SHARED_SECRET })
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  console.error(`❌  Missing in .env: ${missing.join(", ")} (see .env.example)`);
  process.exit(1);
}

const app = new App({ token: SLACK_BOT_TOKEN, appToken: SLACK_APP_TOKEN, signingSecret: SLACK_SIGNING_SECRET, socketMode: true });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const EXPLORER = "https://sepolia.basescan.org";

function actorOf(body: any, context?: any): Actor {
  return {
    kind: "slack",
    teamId: body.team_id ?? body.team?.id ?? context?.teamId ?? body.view?.team_id ?? "",
    userId: body.user_id ?? body.user?.id ?? body.event?.user ?? "",
  };
}

async function ephemeral(client: any, channel: string, user: string, text: string, blocks?: any[]) {
  await client.chat.postEphemeral({ channel, user, text, ...(blocks ? { blocks } : {}) });
}

/** What to tell people for the usual refusals; everything else shows the backend's own reason. */
function friendly(err: any): string {
  switch (err?.code) {
    case "NoBusiness": return "This workspace isn't connected to a notSlack treasury yet. The owner generates a code in the portal (Setup → Slack) and runs `/notslack connect <code>`.";
    case "NotAMember": return "You aren't set up on this treasury. Ask the owner to add the email you use in Slack, then try again.";
    default: return err?.message ?? "Something went wrong.";
  }
}

/** 422 → the plain reason; anything else → log and say try again. */
async function handleNsError(err: any, client: any, channel: string, userId: string) {
  if (err instanceof NsError && err.status === 422) return ephemeral(client, channel, userId, `⚠️ ${friendly(err)}`);
  console.error("orchestrator error:", err?.message ?? err, err?.code ?? "");
  return ephemeral(client, channel, userId, `⚠️ ${failureText(err)}`);
}

/**
 * Call the backend as this Slack user. If they aren't linked yet, link them by their Slack email once and retry:
 * people who sign up for the portal with the same email just work.
 */
async function withLink<T>(client: any, act: Actor, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err: any) {
    if (!(err instanceof NsError) || err.code !== "NotAMember") throw err;
    let email: string | undefined;
    try {
      email = (await client.users.info({ user: act.userId })).user?.profile?.email;
    } catch {
      /* no users:read.email scope */
    }
    if (!email) throw err;
    const linkedId = await linkByEmail(client, act.teamId, email);
    if (!linkedId) throw err;
    const me = (await nsSlack<{ people: { slackUserId: string | null; roles: string[]; status: string }[] }>("people", { teamId: act.teamId })).people.find((p) => p.slackUserId === act.userId);
    if (me) await applyAccess(client, act.teamId, act.userId, me.roles, me.status === "active");
    return run();
  }
}

async function callAs<T>(client: any, act: Actor, action: string, input: object = {}): Promise<T> {
  return withLink(client, act, () => ns<T>(action, act, input));
}

/** What to tell a person when a confirmed action fails: the backend's reason if it gave one, otherwise a short honest line. */
function failureText(err: any): string {
  if (err instanceof NsError) {
    if (err.status === 422 || err.code === "NotAMember" || err.code === "NoBusiness") return friendly(err);
    if (err.status >= 500) return `The treasury backend hit an error${err.message && !/^HTTP \d+$|^internal$/.test(err.message) ? `: ${err.message}` : ""}. Nothing was submitted.`;
    return `The backend refused the request (${err.code ?? err.status}): ${err.message}`;
  }
  return "Could not reach the treasury backend. Nothing was submitted; try again in a moment.";
}

const approvalsChannel = (teamId: string, fallback: string) => getChannel(teamId, "ns-approvals") ?? fallback;
/** Refresh cards and feeds soon after someone acts, instead of waiting for the next poll. */
const refreshSoon = (teamId: string, ms = 4000) => void setTimeout(() => pollTeam(teamId).catch(() => undefined), ms);

const list = (title: string, icon: string, rows: object[][], empty: string) =>
  richText([line([emoji(icon), txt("  " + title, { bold: true })]), ...(rows.length ? [bullets(rows)] : [line([txt(empty, { italic: true })])])]);

// ---------------------------------------------------------------------------
// Posting request cards
// ---------------------------------------------------------------------------
/** The request in plain words from an action result: `view` (payments, swaps) or `request` (owner changes). */
const viewOf = (result: any): RequestView | undefined => result?.view ?? (result?.request?.fn && typeof result.request.amount !== "bigint" && result.request.id ? result.request : undefined);

async function postRequestCard(client: any, act: Actor, fallbackChannel: string, result: any) {
  const view = viewOf(result);
  if (!view) return;
  const channel = approvalsChannel(act.teamId, fallbackChannel);

  // optional PNG card (needs Chromium: set NS_CARD_IMAGES=1)
  if (process.env.NS_CARD_IMAGES === "1" && /pay|swap/i.test(view.fn)) {
    try {
      const { renderPaymentCard, renderSwapCard } = await import("./cards/render.js");
      const [amount, token] = (view.amount ?? "").split(" ");
      const png = /swap/i.test(view.fn)
        ? await renderSwapCard({ fromToken: token, toToken: view.tokenOut ?? "?", amountIn: amount, amountOut: "?", requestId: view.id, next: result.next ?? "" })
        : await renderPaymentCard({ supplierName: view.supplier ?? "Supplier", amount, token, network: "Base Sepolia", requestId: view.id, next: result.next ?? "" });
      await client.filesUploadV2({ channel_id: channel, filename: `${view.fn}-${view.id}.png`, file: png });
    } catch (err) {
      console.error("card image failed, posting blocks only:", err);
    }
  }

  const posted = await client.chat.postMessage({
    channel,
    text: `${view.fn} request ${view.amount ?? ""}${view.supplier ? ` → ${view.supplier}` : ""}`.trim(),
    blocks: buildApprovalCard(cardFromView(view, { next: result.next })),
  });
  if (posted.ts) saveMessage(view.id, act.teamId, channel, posted.ts as string, view.status);
}

// ---------------------------------------------------------------------------
// Connect: /notslack connect <code>
// ---------------------------------------------------------------------------
async function connect(client: any, command: any, code: string) {
  const channelId = command.channel_id;
  const userId = command.user_id;
  if (!code) return ephemeral(client, channelId, userId, "Usage: `/notslack connect NS-XXXX-XXXX`\nGet the code in the portal: *Setup → Slack → Connect Slack*.");
  try {
    const botUserId = (await client.auth.test()).user_id as string | undefined;
    const r = await connectWorkspace(client, command.team_id, command.team_domain, code, SLACK_BOT_TOKEN!, botUserId);
    const made = Object.keys(r.channels).length;
    await ephemeral(
      client,
      channelId,
      userId,
      `Connected to ${r.biz.name}`,
      [
        { type: "header", text: { type: "plain_text", text: `✅ Connected to ${r.biz.name}`, emoji: true } },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text:
              `• *${made}* channels ready (#ns-approvals, #ns-treasury, #ns-transactions, …)\n` +
              `• *${r.linked}* people linked by email and invited by role\n` +
              (r.waiting.length ? `• Waiting to join Slack: ${r.waiting.join(", ")} (they're linked automatically when they join with that email)\n` : "") +
              "\nTry `/notslack overview`.",
          },
        },
      ],
    );
    refreshSoon(command.team_id, 1500);
  } catch (err: any) {
    if (err instanceof NsError && err.status === 422) return ephemeral(client, channelId, userId, `⚠️ ${err.message}`);
    console.error("connect failed:", err);
    await ephemeral(client, channelId, userId, `Could not connect: ${err?.data?.error ?? err?.message ?? "unknown error"}`);
  }
}

// ---------------------------------------------------------------------------
// App Home
// ---------------------------------------------------------------------------
async function publishHome(client: any, act: Actor) {
  try {
    const overview = await callAs<OverviewData>(client, act, "overview");
    const blocks = buildOverviewBlocks(overview);
    const buttons: object[] = [{ type: "button", text: { type: "plain_text", text: "↻ Refresh", emoji: true }, action_id: "ns_home_refresh", value: "refresh" }];
    if (overview.role === "owner" || isAdmin(overview.roles ?? [])) {
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: overview.paused ? "▶ Unpause (owner)" : "⛔ Pause treasury", emoji: true },
        style: overview.paused ? "primary" : "danger",
        action_id: overview.paused ? "ns_unpause_home" : "ns_pause_home",
        value: "x",
        confirm: {
          title: { type: "plain_text", text: overview.paused ? "Unpause?" : "Pause everything?" },
          text: { type: "mrkdwn", text: overview.paused ? "Requests an unpause (time-locked) as the owner." : "No payments or swaps will execute until the owner unpauses." },
          confirm: { type: "plain_text", text: "Yes" },
          deny: { type: "plain_text", text: "Cancel" },
        },
      });
    }
    blocks.push({ type: "divider" }, { type: "actions", elements: buttons });
    await client.views.publish({ user_id: act.userId, view: { type: "home", blocks } });
  } catch (err: any) {
    await client.views.publish({
      user_id: act.userId,
      view: { type: "home", blocks: [{ type: "header", text: { type: "plain_text", text: "💰 notSlack", emoji: true } }, richText([line([emoji("warning"), txt("  " + friendly(err), { italic: true })])])] },
    });
  }
}
app.event("app_home_opened", async ({ event, client, context, body }) => publishHome(client, actorOf({ ...body, user: { id: event.user } }, context)));
app.action("ns_home_refresh", async ({ ack, body, client, context }) => {
  await ack();
  await publishHome(client, actorOf(body, context));
});

// ---------------------------------------------------------------------------
// /notslack …
// ---------------------------------------------------------------------------
const HELP = [
  "*notSlack commands*",
  "`/notslack overview` — balances, limits, suppliers, pending",
  "`/notslack pay [supplier amount token]` · `/notslack swap [from to amount]`",
  "`/notslack invoice <pasted invoice>` — Invoice Bot pays it (auto-pay) or sends it for approval",
  "`/notslack agents` — your agents and their status · `report` — a treasury report now · `bill add|list|remove` — recurring bills",
  "`/notslack requests` · `transactions` · `activity` · `team` · `limits`",
  "`/notslack supplier list` · owner: `supplier add <name> <0xaddress>` · `supplier remove <name>`",
  "`/notslack pause [reason]` (guardian) · owner: `unpause` · `timelock <hours>`",
  "`/notslack connect <code>` · `sync` (re-link people and channel access)",
  "Or @mention me / DM me in plain English; I always ask you to confirm before anything changes.",
].join("\n");

app.command("/notslack", async ({ command, ack, client, context }) => {
  await ack();
  const [sub = "", ...rest] = (command.text ?? "").trim().split(/\s+/);
  const act = actorOf(command, context);
  const channelId = command.channel_id;
  const userId = command.user_id;
  const say = (text: string, blocks?: any[]) => ephemeral(client, channelId, userId, text, blocks);
  const verb = sub.toLowerCase();

  try {
    if (verb === "connect") return await connect(client, command, rest[0] ?? "");
    if (verb === "help") return await say("notSlack help", [{ type: "section", text: { type: "mrkdwn", text: HELP } }]);

    // ---- agents ------------------------------------------------------------
    if (verb === "agents" || verb === "agent") {
      const [what, ...nameParts] = rest;
      if (what === "on" || what === "off") {
        const me = await callAs<OverviewData>(client, act, "overview");
        if (me.role !== "owner") return await say("Only the owner can switch agents on or off.");
        const a = agentById(nameParts.join(" "));
        if (!a) return await say(`No agent called "${nameParts.join(" ")}". Names: ${AGENTS.map((x) => x.name).join(", ")}.`);
        setEnabled(act.teamId, a.id, what === "on");
        return await say(`${a.emoji} *${a.name}* is now ${what === "on" ? "on" : "off"}.`);
      }
      return await say("Your notSlack agents", rosterBlocks(act.teamId));
    }
    if (verb === "report") {
      const me = await callAs<OverviewData>(client, act, "overview");
      if (me.role !== "owner" && !(me.roles ?? []).some((r) => ["GUARDIAN", "FAST_APPROVER", "REQUESTER"].includes(r))) return await say("Only team members can ask for a report.");
      await say("📊 Building the report…");
      return await reportNow(client, act.teamId);
    }
    if (verb === "bill" || verb === "bills") {
      const [action = "list", ...b] = rest;
      if (action === "list") {
        const bills = listBills(act.teamId);
        return await say(bills.length ? bills.map((x) => `#${x.id} · ${x.supplier} · ${x.amount} ${x.token} · day ${x.day} of the month${x.lastRun ? ` · last paid ${x.lastRun}` : ""}`).join("\n") : "No recurring bills. Add one: `/notslack bill add <supplier> <amount> <token> <day 1-28>`");
      }
      const me = await callAs<OverviewData>(client, act, "overview");
      if (me.role !== "owner") return await say("Only the owner can add or remove recurring bills.");
      if (action === "remove") return await say(removeBill(act.teamId, Number(b[0])) ? "Removed." : "No bill with that number.");
      if (action === "add") {
        const day = Number(b[b.length - 1]);
        const token = (b[b.length - 2] ?? "").toUpperCase() === "OPENUSD" ? "OpenUSD" : (b[b.length - 2] ?? "").toUpperCase();
        const amount = b[b.length - 3];
        const supplier = b.slice(0, -3).join(" ");
        if (!supplier || !(Number(amount) > 0) || !["USDC", "OpenUSD", "ETH"].includes(token) || !(day >= 1 && day <= 28)) return await say("Usage: `/notslack bill add <supplier> <amount> <USDC|OpenUSD|ETH> <day 1-28>`");
        if (!me.suppliers.some((s) => s.name.toLowerCase() === supplier.toLowerCase())) return await say(`"${supplier}" is not a registered supplier. Add it first.`);
        const id = addBill(act.teamId, { supplier, amount, token, day, addedBy: act.userId });
        return await say(`Recurring bill #${id}: *${supplier}* ${amount} ${token} on day ${day} each month. Recurring Bills pays it through Invoice Bot (auto-pay if eligible, otherwise an approver).`);
      }
      return await say("Usage: `/notslack bill list | add <supplier> <amount> <token> <day> | remove <number>`");
    }
    if (verb === "invoice") {
      await say("🧾 Invoice Bot is reading it…");
      return await handleInvoice(client, act, channelId, undefined, `invoice ${rest.join(" ")}`);
    }

    // ---- overview ----------------------------------------------------------
    if (!verb || verb === "overview" || verb === "balance") {
      const overview = await callAs<OverviewData>(client, act, "overview");
      return await say("Treasury overview", buildOverviewBlocks(overview));
    }

    // ---- pay ---------------------------------------------------------------
    if (verb === "pay") {
      const [supplier, amount, token, ...why] = rest;
      if (supplier && amount && token) {
        const result = await callAs<any>(client, act, "requestPayment", { to: supplier, token: token.toUpperCase(), amount, reason: why.join(" ") || undefined, idempotencyKey: command.trigger_id });
        await postRequestCard(client, act, channelId, result);
        refreshSoon(act.teamId);
        return await say(`Requested: ${result.next}`);
      }
      let suppliers: string[] = [];
      try {
        suppliers = (await callAs<OverviewData>(client, act, "overview")).suppliers.map((s) => s.name);
      } catch {
        /* the modal still opens; the backend will explain any refusal */
      }
      return void (await client.views.open({ trigger_id: command.trigger_id, view: buildPayModal({ suppliers, channelId, prefill: { supplier, amount, token } }) }));
    }

    // ---- swap --------------------------------------------------------------
    if (verb === "swap") {
      const [fromToken, toToken, amount] = rest;
      return void (await client.views.open({ trigger_id: command.trigger_id, view: buildSwapModal({ channelId, prefill: { fromToken, toToken, amount } }) }));
    }

    // ---- pause / unpause ---------------------------------------------------
    if (verb === "pause") {
      const reason = rest.join(" ") || undefined;
      await callAs(client, act, "pause", { reason });
      refreshSoon(act.teamId, 2000);
      return await say("⛔ Pause requested. #ns-alerts is notified once it is on-chain; no payments or swaps run while paused.");
    }
    if (verb === "unpause") {
      const r = await callAs<any>(client, act, "ownerAction", { op: "change", change: { op: "unpause", reason: rest.join(" ") || undefined } });
      await postRequestCard(client, act, channelId, r);
      return await say(`Unpause requested: ${r.next ?? "time-locked, the owner releases it after the veto window"}`);
    }

    // ---- reads -------------------------------------------------------------
    if (verb === "requests") {
      const rs = await callAs<(RequestView & { requester?: string })[]>(client, act, "requests");
      const open = rs.filter((r) => ["NEW", "REQUESTED", "PENDING", "APPROVING"].includes(r.status)).slice(0, 15);
      const rows = (open.length ? open : rs.slice(0, 10)).map((r) => [emoji(r.status === "COMPLETED" ? "white_check_mark" : r.status === "PENDING" ? "raised_hand" : "hourglass_flowing_sand"), txt(`  ${r.fn} ${r.amount ?? ""}${r.supplier ? " → " + r.supplier : ""} · ${r.status}  `), txt(r.id.slice(0, 8) + "…", { code: true })]);
      return await say("Requests", [list(open.length ? "Open requests" : "Recent requests", "inbox_tray", rows, "No requests yet.")]);
    }
    if (verb === "transactions" || verb === "tx") {
      const txs = await callAs<{ hash: string; tag: string; label: string; status: string }[]>(client, act, "transactions");
      const text = txs.slice(0, 12).map((t) => `${t.status === "success" ? "✅" : t.status === "reverted" ? "❌" : "⏳"} \`${t.tag}\` ${t.label} · <${EXPLORER}/tx/${t.hash}|${t.hash.slice(0, 8)}… ↗>`).join("\n") || "No transactions yet.";
      return await say("Transactions", [{ type: "section", text: { type: "mrkdwn", text } }]);
    }
    if (verb === "activity") {
      const acts = await callAs<{ text: string; tone: string }[]>(client, act, "activity");
      const icon: Record<string, string> = { ok: "✅", refused: "⚠️", pending: "⏳", info: "•" };
      const text = acts.slice(0, 12).map((a) => `${icon[a.tone] ?? "•"} ${a.text}`).join("\n") || "Nothing yet.";
      return await say("Activity", [{ type: "section", text: { type: "mrkdwn", text } }]);
    }
    if (verb === "team") {
      const t = await callAs<{ members: { kind: string; name: string; roles: string[]; status: string }[] }>(client, act, "team");
      const rows = t.members.map((m) => [emoji(m.kind === "agent" ? "robot_face" : "bust_in_silhouette"), txt(`  ${m.name}`, { bold: true }), txt(`  ${m.roles.join(", ") || "no roles"}${m.status === "revoked" ? " · revoked" : ""}`, { italic: true })]);
      return await say("Team", [list("Team", "busts_in_silhouette", rows, "No members.")]);
    }
    if (verb === "limits" || verb === "policies") {
      const p = await callAs<Record<string, Record<string, any>>>(client, act, "policies");
      const text = Object.entries(p).map(([tok, v]) => `*${tok}*: ${Object.entries(v).map(([k, x]) => `${k} ${typeof x === "object" ? JSON.stringify(x) : x}`).join(" · ")}`).join("\n") || "No limits.";
      return await say("Limits", [{ type: "section", text: { type: "mrkdwn", text } }]);
    }

    // ---- suppliers ---------------------------------------------------------
    if (verb === "supplier" || verb === "suppliers") {
      const [action = "list", ...args] = rest;
      if (action === "list") {
        const o = await callAs<OverviewData>(client, act, "overview");
        const rows = o.suppliers.map((s) => [emoji(s.autoPay ? "repeat" : "bust_in_silhouette"), txt("  " + s.name + (s.autoPay ? "  (auto-pay)" : ""))]);
        return await say("Suppliers", [list("Suppliers", "office", rows, "No suppliers yet.")]);
      }
      if (action === "add") {
        const address = args[args.length - 1];
        const name = args.slice(0, -1).join(" ");
        if (!name || !/^0x[0-9a-fA-F]{40}$/.test(address ?? "")) return await say("Usage: `/notslack supplier add <name> <0xaddress>`");
        const me = await callAs<OverviewData>(client, act, "overview");
        if (me.role !== "owner") {
          await postProposal(client, act.teamId, act.userId, "addSupplier", { name, address }, channelId);
          return await say(`Sent to the owner for approval: add supplier *${name}*. They are tagged in #ns-approvals.`);
        }
        const r = await callAs<any>(client, act, "ownerAction", { op: "change", change: { op: "setRecipient", address, ok: true, name } });
        await postRequestCard(client, act, channelId, r);
        return await say(`Supplier *${name}* requested. ${r.next}`);
      }
      if (action === "remove") {
        const name = args.join(" ");
        const o = await callAs<OverviewData & { suppliers: { name: string; address: string }[] }>(client, act, "overview");
        const s = o.suppliers.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!s) return await say(`No supplier called "${name}". Try \`/notslack supplier list\`.`);
        if (o.role !== "owner") {
          await postProposal(client, act.teamId, act.userId, "removeSupplier", { name: s.name }, channelId);
          return await say(`Sent to the owner for approval: remove supplier *${s.name}*. They are tagged in #ns-approvals.`);
        }
        const r = await callAs<any>(client, act, "ownerAction", { op: "change", change: { op: "setRecipient", address: s.address, ok: false, name: s.name } });
        await postRequestCard(client, act, channelId, r);
        return await say(`Removal of *${s.name}* requested. ${r.next}`);
      }
      return await say("Usage: `/notslack supplier list | add <name> <0xaddress> | remove <name>`");
    }

    // ---- time lock ---------------------------------------------------------
    if (verb === "timelock") {
      const hours = Number(rest[0]);
      if (!Number.isFinite(hours) || hours <= 0) return await say("Usage: `/notslack timelock <hours>` (owner; between 1 hour and 90 days)");
      const r = await callAs<any>(client, act, "ownerAction", { op: "timeLock", seconds: String(Math.round(hours * 3600)), reason: rest.slice(1).join(" ") || undefined });
      refreshSoon(act.teamId);
      return await say(`Time lock change submitted: ${r.next ?? "done"}`);
    }

    // ---- re-sync people ----------------------------------------------------
    if (verb === "sync") {
      const r = await syncPeople(client, act.teamId);
      return await say(`Synced: ${r.linked} linked.${r.waiting.length ? ` Waiting for: ${r.waiting.join(", ")}.` : ""}`);
    }

    return await say("Unknown command. Try `/notslack help`.");
  } catch (err) {
    await handleNsError(err, client, channelId, userId);
  }
});

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------
app.view("ns_pay_submit", async ({ ack, view, body, client, context }) => {
  await ack();
  const { supplier, amount, token, reason, channelId } = readPaySubmission(view);
  const act = actorOf(body, context);
  try {
    const result = await callAs<any>(client, act, "requestPayment", { to: supplier, token, amount, reason, idempotencyKey: view.id });
    await postRequestCard(client, act, channelId, result);
    refreshSoon(act.teamId);
  } catch (err) {
    await handleNsError(err, client, channelId || approvalsChannel(act.teamId, act.userId), act.userId);
  }
});

app.view("ns_swap_submit", async ({ ack, view, body, client, context }) => {
  await ack();
  const { fromToken, toToken, amount, reason, channelId } = readSwapSubmission(view);
  const act = actorOf(body, context);
  try {
    const result = await callAs<any>(client, act, "swap", { tokenIn: fromToken, tokenOut: toToken, amountIn: amount, reason, idempotencyKey: view.id });
    await postRequestCard(client, act, channelId, result);
    refreshSoon(act.teamId);
  } catch (err) {
    await handleNsError(err, client, channelId || approvalsChannel(act.teamId, act.userId), act.userId);
  }
});

for (const [callback, action, done] of [
  ["ns_veto_confirm", "veto", "🚫 Vetoed"],
  ["ns_reject_confirm", "reject", "❌ Rejected"],
] as const) {
  app.view(callback, async ({ ack, view, body, client, context }) => {
    await ack();
    const { requestId, reason } = readVetoSubmission(view);
    const act = actorOf(body, context);
    const channel = approvalsChannel(act.teamId, act.userId);
    try {
      await callAs(client, act, action, { requestId, reason });
      await ephemeral(client, channel, act.userId, `${done} request \`${requestId.slice(0, 8)}…\``);
      refreshSoon(act.teamId, 3000);
    } catch (err) {
      await handleNsError(err, client, channel, act.userId);
    }
  });
}

// ---------------------------------------------------------------------------
// Card buttons
// ---------------------------------------------------------------------------
const channelOf = (body: any, act: Actor) => body.channel?.id ?? approvalsChannel(act.teamId, act.userId);

app.action("ns_approve", async ({ ack, body, client, context }) => {
  await ack();
  const requestId = (body as any).actions[0].value as string;
  const act = actorOf(body, context);
  const channel = channelOf(body, act);
  try {
    await callAs(client, act, "approve", { requestId });
    await ephemeral(client, channel, act.userId, "✅ Approved. Executing on-chain; the card updates when it's confirmed.");
    refreshSoon(act.teamId, 3000);
  } catch (err) {
    await handleNsError(err, client, channel, act.userId);
  }
});

for (const [actionId, label, callback] of [
  ["ns_reject", "Reject", "ns_reject_confirm"],
  ["ns_veto", "Veto", "ns_veto_confirm"],
] as const) {
  app.action(actionId, async ({ ack, body, client }) => {
    await ack();
    const requestId = (body as any).actions[0].value as string;
    const header = (body as any).message?.blocks?.[0]?.text?.text ?? "this request";
    try {
      await client.views.open({ trigger_id: (body as any).trigger_id, view: buildVetoModal({ requestId, amount: header, label, action: callback }) });
    } catch (err) {
      console.error(`views.open ${label} modal failed:`, err);
    }
  });
}

// Release / Cancel are owner actions: the backend signs them with the owner's wallet
for (const [actionId, op, done] of [
  ["ns_release", "release", "🔓 Released. Executing on-chain; the card updates when it's confirmed."],
  ["ns_owner_cancel", "cancel", "🗑 Cancelled."],
] as const) {
  app.action(actionId, async ({ ack, body, client, context }) => {
    await ack();
    const requestId = (body as any).actions[0].value as string;
    const act = actorOf(body, context);
    const channel = channelOf(body, act);
    try {
      await callAs(client, act, "ownerAction", { op, requestId });
      await ephemeral(client, channel, act.userId, done);
      refreshSoon(act.teamId, 3000);
    } catch (err) {
      await handleNsError(err, client, channel, act.userId);
    }
  });
}

app.action("ns_pause_home", async ({ ack, body, client, context }) => {
  await ack();
  const act = actorOf(body, context);
  try {
    await callAs(client, act, "pause", {});
    refreshSoon(act.teamId, 2000);
  } catch (err) {
    await handleNsError(err, client, act.userId, act.userId).catch(() => undefined);
  }
  await publishHome(client, act);
});
app.action("ns_unpause_home", async ({ ack, body, client, context }) => {
  await ack();
  const act = actorOf(body, context);
  try {
    const r = await callAs<any>(client, act, "ownerAction", { op: "change", change: { op: "unpause" } });
    await postRequestCard(client, act, act.userId, r);
  } catch (err) {
    await handleNsError(err, client, act.userId, act.userId).catch(() => undefined);
  }
  await publishHome(client, act);
});

// ---------------------------------------------------------------------------
// Natural-language agent: @mention and DM. Reads answer directly; changes need a Confirm click.
// ---------------------------------------------------------------------------
const PENDING_TTL_MS = 10 * 60 * 1000;

/** Invoice Bot: read a pasted invoice and pay it (auto-pay) or send it for approval, posting as the bot. */
async function handleInvoice(client: any, act: Actor, channelId: string, threadTs: string | undefined, text: string) {
  let me: OverviewData | undefined;
  try {
    me = await callAs<OverviewData>(client, act, "overview");
  } catch (err) {
    return ephemeral(client, channelId, act.userId, `⚠️ ${err instanceof NsError ? friendly(err) : "Could not check your role."}`);
  }
  const out = await runInvoice(text, { asker: me, key: process.env.INVOICE_BOT_KEY }).catch((e) => ({ text: `⚠️ ${e?.message ?? "Invoice Bot failed"}` }));
  await client.chat.postMessage({ channel: channelId, thread_ts: threadTs, text: out.text, username: "Invoice Bot", icon_emoji: ":receipt:", mrkdwn: true });
  recordRun(act.teamId, "invoice", out.text.replace(/[*_`]/g, "").slice(0, 100));
}

async function handleAgentMessage(client: any, act: Actor, channelId: string, threadTs: string | undefined, userText: string, isDm: boolean) {
  if (/^invoice\b/i.test(userText.trim())) return handleInvoice(client, act, channelId, threadTs, userText.trim());
  let context: OverviewData | undefined;
  try {
    context = await callAs<OverviewData>(client, act, "overview");
  } catch (err) {
    if (err instanceof NsError && (err.code === "NotAMember" || err.code === "NoBusiness")) return ephemeral(client, channelId, act.userId, `⚠️ ${friendly(err)}`);
    /* anything else: let the agent try, it will report through its tools */
  }
  const result = await runAgent(userText, act, context, `${channelId}:${threadTs ?? "main"}`);
  if (!result.ok) return ephemeral(client, channelId, act.userId, `⚠️ ${result.error}`);

  await client.chat.postMessage({ channel: channelId, thread_ts: threadTs, text: result.text, mrkdwn: true });

  for (const p of result.proposals) {
    if (OWNER_ONLY.has(p.tool) && context && context.role !== "owner") {
      const sent = await postProposal(client, act.teamId, act.userId, p.tool, p.input, channelId).catch(() => ({ ok: false, channel: channelId }));
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: threadTs,
        text: sent.ok ? `📨 Sent to the owner for approval: ${summarize(p.tool, p.input)}. They are tagged in <#${sent.channel}>.` : "⚠️ I could not reach the owner's channel. Try again in a moment.",
      });
      continue;
    }
    const id = randomUUID();
    savePendingAction({ id, teamId: act.teamId, userId: act.userId, channelId, tool: p.tool, input: p.input, createdAt: Date.now() });
    const blocks = [
      { type: "section", text: { type: "mrkdwn", text: `*Confirm:* ${summarize(p.tool, p.input)}` } },
      {
        type: "actions",
        elements: [
          { type: "button", text: { type: "plain_text", text: "Confirm", emoji: true }, style: "primary", action_id: "ns_agent_confirm", value: id },
          { type: "button", text: { type: "plain_text", text: "Cancel", emoji: true }, action_id: "ns_agent_cancel", value: id },
        ],
      },
      { type: "context", elements: [{ type: "mrkdwn", text: "Only you can confirm this. It expires in 10 minutes." }] },
    ];
    if (isDm) await client.chat.postMessage({ channel: channelId, thread_ts: threadTs, text: summarize(p.tool, p.input), blocks });
    else await client.chat.postEphemeral({ channel: channelId, user: act.userId, thread_ts: threadTs, text: summarize(p.tool, p.input), blocks });
  }
}

app.action("ns_agent_cancel", async ({ ack, body, respond }) => {
  await ack();
  const id = (body as any).actions[0].value as string;
  const pending = peekPendingAction(id);
  if (pending && pending.userId !== (body as any).user.id) return;
  takePendingAction(id);
  await respond({ replace_original: true, text: "Cancelled." });
});

app.action("ns_agent_confirm", async ({ ack, body, client, context, respond }) => {
  await ack();
  const id = (body as any).actions[0].value as string;
  const pending = peekPendingAction(id);
  if (!pending) return void (await respond({ replace_original: true, text: "That confirmation expired or was already used." }));
  if (pending.userId !== (body as any).user.id) return void (await respond({ replace_original: false, response_type: "ephemeral", text: "Only the person who asked can confirm this." }));
  if (Date.now() - pending.createdAt > PENDING_TTL_MS) {
    takePendingAction(id);
    return void (await respond({ replace_original: true, text: "That confirmation expired. Ask me again." }));
  }
  if (!takePendingAction(id)) return; // a double click: the first one runs it
  const act: Actor = { kind: "slack", teamId: pending.teamId, userId: pending.userId };
  try {
    const result = await withLink(client, act, () => dispatchTool(pending.tool, act, pending.input, id));
    await postRequestCard(client, act, pending.channelId, result);
    refreshSoon(act.teamId, 3000);
    await respond({ replace_original: true, text: `✅ ${summarize(pending.tool, pending.input)}${result?.next ? `\n_${result.next}_` : ""}` });
  } catch (err: any) {
    const reason = failureText(err);
    if (!(err instanceof NsError && err.status === 422)) console.error("confirm failed:", err?.message ?? err, err?.code ?? "");
    await respond({ replace_original: true, text: `⚠️ ${reason}` });
  }
});

app.action("ns_prop_approve", async ({ ack, body, client, respond }) => {
  await ack();
  const id = (body as any).actions[0].value as string;
  const teamId = (body as any).team?.id ?? "";
  const clicker = (body as any).user.id as string;
  const act: Actor = { kind: "slack", teamId, userId: clicker };
  const prop = loadProposal(teamId, id);
  if (!prop) return void (await respond({ replace_original: false, response_type: "ephemeral", text: "That proposal was already handled or has expired." }));
  if (expired(prop)) {
    takeProposal(teamId, id);
    return void (await respond({ replace_original: true, blocks: proposalBlocks(prop, { text: "⏰ Expired. Ask again." }), text: "Expired." }));
  }
  try {
    const me = await callAs<OverviewData>(client, act, "overview");
    if (me.role !== "owner") return void (await respond({ replace_original: false, response_type: "ephemeral", text: "Only the owner can approve this." }));
  } catch (err) {
    return void (await respond({ replace_original: false, response_type: "ephemeral", text: `⚠️ ${err instanceof NsError ? friendly(err) : "Could not check your role."}` }));
  }
  if (!takeProposal(teamId, id)) return; // a double click: the first one runs it
  try {
    const result = await withLink(client, act, () => dispatchTool(prop.tool, act, prop.input, id));
    await postRequestCard(client, act, prop.channelId, result);
    refreshSoon(teamId, 3000);
    await respond({ replace_original: true, text: "Approved.", blocks: proposalBlocks(prop, { text: `✅ Approved by <@${clicker}> and submitted.${result?.next ? ` ${result.next}` : ""}` }) });
  } catch (err: any) {
    const reason = failureText(err);
    if (!(err instanceof NsError && err.status === 422)) console.error("proposal approve failed:", err?.message ?? err, err?.code ?? "");
    await respond({ replace_original: true, text: "Failed.", blocks: proposalBlocks(prop, { text: `⚠️ <@${clicker}> approved, but it could not be submitted: ${reason}` }) });
  }
});

app.action("ns_prop_decline", async ({ ack, body, respond }) => {
  await ack();
  const id = (body as any).actions[0].value as string;
  const teamId = (body as any).team?.id ?? "";
  const clicker = (body as any).user.id as string;
  const prop = loadProposal(teamId, id);
  if (!prop) return void (await respond({ replace_original: false, response_type: "ephemeral", text: "That proposal was already handled or has expired." }));
  if (clicker !== prop.by) {
    // the owner may decline; anyone else may not. The backend decides who the owner is, so check with the people list.
    const owners = await ownerIds(teamId).catch(() => [] as string[]);
    if (!owners.includes(clicker)) return void (await respond({ replace_original: false, response_type: "ephemeral", text: "Only the owner or the person who asked can decline this." }));
  }
  if (!takeProposal(teamId, id)) return;
  await respond({ replace_original: true, text: "Declined.", blocks: proposalBlocks(prop, { text: `✖ Declined by <@${clicker}>.` }) });
});

app.event("app_mention", async ({ event, client, context, body }) => {
  const e = event as any;
  const text = String(e.text ?? "").replace(/^<@[A-Z0-9]+>\s*/, "").trim();
  if (!text) return;
  const act = actorOf({ ...body, user: { id: e.user } }, context);
  await handleAgentMessage(client, act, e.channel, e.thread_ts ?? e.ts, text, false);
});

app.message(async ({ message, client, context, body }) => {
  const m = message as any;
  if (m.subtype || m.bot_id || m.channel_type !== "im" || !String(m.text ?? "").trim()) return;
  const act = actorOf({ ...body, user: { id: m.user } }, context);
  await handleAgentMessage(client, act, m.channel, undefined, m.text, true);
});

// ---------------------------------------------------------------------------
// New people: link by email and add to the right channels
// ---------------------------------------------------------------------------
app.event("team_join", async ({ client, context, body }) => {
  const teamId = (body as any).team_id ?? context.teamId;
  if (teamId) await syncPeople(client, teamId).catch((e) => console.warn("team_join sync:", e?.message ?? e));
});

// ---------------------------------------------------------------------------
// BullMQ: the indexer announces status changes; we refresh that card straight away.
// (The feed poller covers the same ground every 20 s, so Redis is optional.)
// ---------------------------------------------------------------------------
if (REDIS_URL) {
  const worker = new Worker(
    "notslack-slack-updates",
    async (job) => {
      const msg = getMessage(job.data?.requestId);
      if (msg) await pollTeam(msg.teamId);
      else for (const t of installedTeams()) await pollTeam(t);
    },
    { connection: { url: REDIS_URL } },
  );
  worker.on("failed", (job, err) => console.error(`BullMQ job ${job?.id} failed:`, err.message));
} else {
  console.log("REDIS_URL not set: relying on the 20 s feed poll for status updates");
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
(async () => {
  await app.start();
  console.log("⚡️ notSlack Slack app running (Socket Mode)");
  startFeed();

  // roles change and people get revoked in the portal: re-sync channel access every 10 minutes
  setInterval(async () => {
    prunePendingActions();
    for (const teamId of installedTeams()) await syncPeople(app.client, teamId).catch((e) => console.warn("periodic sync:", e?.message ?? e));
  }, 10 * 60 * 1000);

  const port = Number(process.env.PORT) || 3001;
  createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("notslack-slack ok\n");
  }).listen(port, () => console.log(`🩺 health check on :${port}`));
})();
