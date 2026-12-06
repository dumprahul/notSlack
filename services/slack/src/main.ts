/**
 * main.ts — notSlack Slack Bolt app (Socket Mode)
 *
 * Registers all slash commands, block actions, modals, and the App Home tab.
 * Starts the BullMQ worker that consumes notslack-slack-updates and edits
 * approval cards in place when request status changes arrive from the backend.
 *
 * Identity rule: actor is always built from body.team.id + body.user.id.
 * Never read identity from message text.
 *
 * Error rule: 422 from the orchestrator → ephemeral reply with reason.
 *             500 → "something went wrong, try again".
 */

import "dotenv/config";
import { App } from "@slack/bolt";

import { Worker } from "bullmq";
import { createServer } from "node:http";

import { ns, type Actor } from "./notslack.js";
import {
  saveInstallation,
  getInstallation,
  saveChannel,
  getChannel,
  saveMessage,
  getMessage,
  type Purpose,
} from "./store.js";
import { richText, line, bullets, txt, emoji, link } from "./ui/rich.js";
import { buildApprovalCard, type ApprovalCardInput, type RequestStatus } from "./cards/approval.js";
import { buildOverviewBlocks, type OverviewData } from "./cards/overview.js";
import { renderPaymentCard } from "./cards/render.js";
import { renderSwapCard } from "./cards/render.js";
import { buildPayModal, readPaySubmission } from "./modals/pay-modal.js";
import { buildSwapModal, readSwapSubmission } from "./modals/swap-modal.js";
import { buildVetoModal, readVetoSubmission } from "./modals/veto-modal.js";
import { runAgent } from "./agent/runner.js";

// ---------------------------------------------------------------------------
// Env checks
// ---------------------------------------------------------------------------
const {
  SLACK_BOT_TOKEN,
  SLACK_APP_TOKEN,
  SLACK_SIGNING_SECRET,
  REDIS_URL,
} = process.env;

if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN || !SLACK_SIGNING_SECRET) {
  console.error("❌  Missing SLACK_BOT_TOKEN / SLACK_APP_TOKEN / SLACK_SIGNING_SECRET");
  process.exit(1);
}
if (!REDIS_URL) {
  console.error("❌  Missing REDIS_URL (needed for BullMQ status events)");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Bolt app
// ---------------------------------------------------------------------------
const app = new App({
  token: SLACK_BOT_TOKEN,
  appToken: SLACK_APP_TOKEN,
  signingSecret: SLACK_SIGNING_SECRET,
  socketMode: true,
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function actor(body: any): Actor {
  return { kind: "slack", teamId: body.team_id ?? body.team?.id, userId: body.user_id ?? body.user?.id };
}

/** Post an ephemeral message — used for 422 refusals and personal data. */
async function ephemeral(client: any, channel: string, userId: string, text: string) {
  await client.chat.postEphemeral({ channel, user: userId, text });
}

/**
 * Handle any error from ns():
 *   422 → show reason ephemerally (expected business refusal)
 *   else → log + show generic message
 */
async function handleNsError(
  err: any,
  client: any,
  channel: string,
  userId: string
): Promise<void> {
  if (err?.status === 422) {
    await ephemeral(client, channel, userId, `⚠️ ${err.message}`);
  } else {
    console.error("orchestrator error:", err);
    await ephemeral(client, channel, userId, "Something went wrong — please try again.");
  }
}

/** Resolve the #ns-approvals channel for a team, falling back to the DM channel. */
function approvalsChannel(teamId: string, fallback: string): string {
  return getChannel(teamId, "ns-approvals") ?? fallback;
}

// ---------------------------------------------------------------------------
// Channel provisioning — called once on install
// ---------------------------------------------------------------------------
const NS_CHANNELS: Purpose[] = [
  "ns-approvals",
  "ns-treasury",
  "ns-transactions",
  "ns-suppliers",
  "ns-team",
  "ns-agents",
  "ns-settings",
  "ns-activity",
  "ns-alerts",
];

async function provisionChannels(client: any, teamId: string) {
  for (const purpose of NS_CHANNELS) {
    const existing = getChannel(teamId, purpose);
    if (existing) continue; // idempotent — already provisioned

    try {
      // Check if channel already exists by name
      let channelId: string | undefined;
      const listRes = await client.conversations.list({ types: "public_channel,private_channel", limit: 200 });
      const found = (listRes.channels ?? []).find((c: any) => c.name === purpose);
      if (found) {
        channelId = found.id;
        // Make sure the bot is a member
        try { await client.conversations.join({ channel: channelId! }); } catch {}
      } else {
        const createRes = await client.conversations.create({
          name: purpose,
          is_private: purpose === "ns-approvals" || purpose === "ns-team",
        });
        channelId = createRes.channel?.id;
      }
      if (channelId) {
        saveChannel(teamId, purpose, channelId);
        console.log(`✅ channel ${purpose} → ${channelId}`);
      }
    } catch (err: any) {
      console.error(`channel provision failed for ${purpose}:`, err?.data?.error ?? err);
    }
  }
}

// ---------------------------------------------------------------------------
// App Home tab
// ---------------------------------------------------------------------------
app.event("app_home_opened", async ({ event, client }) => {
  const teamId = (event as any).view?.team_id ?? "";
  const userId = event.user;

  // We need a valid teamId. For Socket Mode apps it's available on the team field.
  // Fall back to empty — overview will 422 with NoBusiness if not linked.
  const act: Actor = { kind: "slack", teamId, userId };

  try {
    const overview = await ns<OverviewData>("overview", act);
    const blocks = buildOverviewBlocks(overview);

    // Owner gets a Pause button in the Home tab
    if (overview.role === "owner" || overview.role === "guardian") {
      blocks.push({ type: "divider" });
      blocks.push({
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "⛔ Pause treasury", emoji: true },
            style: "danger",
            action_id: "ns_pause_home",
            value: "pause",
          },
        ],
      });
    }

    await client.views.publish({
      user_id: userId,
      view: { type: "home", blocks },
    });
  } catch (err: any) {
    const msg =
      err?.code === "NoBusiness"
        ? "Your workspace isn't linked to a notSlack business yet. Ask your owner to complete onboarding."
        : err?.code === "UnknownMember"
        ? "Your Slack account isn't linked yet. Ask your admin to link your account."
        : "Could not load treasury data.";

    await client.views.publish({
      user_id: userId,
      view: {
        type: "home",
        blocks: [
          { type: "header", text: { type: "plain_text", text: "💰 notSlack", emoji: true } },
          richText([line([emoji("warning"), txt("  " + msg, { italic: true })])]),
        ],
      },
    });
  }
});

// ---------------------------------------------------------------------------
// /notslack overview
// ---------------------------------------------------------------------------
app.command("/notslack", async ({ command, ack, client }) => {
  await ack();
  const [sub, ...rest] = (command.text ?? "").trim().split(/\s+/);
  const act = actor(command);
  const channelId = command.channel_id;
  const userId = command.user_id;

  // ---- overview / balance --------------------------------------------------
  if (!sub || sub === "overview" || sub === "balance") {
    try {
      const overview = await ns<OverviewData>("overview", act);
      const blocks = buildOverviewBlocks(overview);
      await client.chat.postEphemeral({ channel: channelId, user: userId, blocks, text: "Treasury overview" });
    } catch (err) {
      await handleNsError(err, client, channelId, userId);
    }
    return;
  }

  // ---- pay -----------------------------------------------------------------
  if (sub === "pay") {
    // /notslack pay <supplier> <amount> <token> [reason...]
    // If not enough args, open a modal.
    const [supplierArg, amountArg, tokenArg, ...reasonParts] = rest;

    if (supplierArg && amountArg && tokenArg) {
      // Full args — submit directly
      try {
        const result = await ns<any>("requestPayment", act, {
          to: supplierArg,
          token: tokenArg.toUpperCase(),
          amount: amountArg,
          reason: reasonParts.join(" ") || undefined,
          idempotencyKey: command.trigger_id,
        });
        await postPaymentCard(client, act, channelId, result, { channelId });
      } catch (err) {
        await handleNsError(err, client, channelId, userId);
      }
    } else {
      // Open modal — fetch supplier list from overview first
      let suppliers: string[] = [];
      try {
        const overview = await ns<OverviewData>("overview", act);
        suppliers = overview.suppliers.map((s) => s.name);
      } catch {}

      try {
        await client.views.open({
          trigger_id: command.trigger_id,
          view: buildPayModal({
            suppliers,
            channelId,
            prefill: {
              supplier: supplierArg,
              amount: amountArg,
              token: tokenArg,
            },
          }),
        });
      } catch (err) {
        console.error("views.open pay modal failed:", err);
      }
    }
    return;
  }

  // ---- swap ----------------------------------------------------------------
  if (sub === "swap") {
    // /notslack swap <fromToken> <toToken> <amount>
    const [fromToken, toToken, amountArg] = rest;
    try {
      await client.views.open({
        trigger_id: command.trigger_id,
        view: buildSwapModal({
          channelId,
          prefill: { fromToken, toToken, amount: amountArg },
        }),
      });
    } catch (err) {
      console.error("views.open swap modal failed:", err);
    }
    return;
  }

  // ---- pause ---------------------------------------------------------------
  if (sub === "pause") {
    const reason = rest.join(" ") || undefined;
    try {
      await ns("pause", act, { reason });
      await client.chat.postEphemeral({
        channel: channelId,
        user: userId,
        text: "⛔ Treasury paused. No payments or swaps will execute until unpaused.",
      });
      // Alert the alerts channel
      const alertsChannel = getChannel(act.teamId, "ns-alerts");
      if (alertsChannel) {
        await client.chat.postMessage({
          channel: alertsChannel,
          text: `⛔ *Treasury paused* by <@${userId}>${reason ? " — " + reason : ""}`,
        });
      }
    } catch (err) {
      await handleNsError(err, client, channelId, userId);
    }
    return;
  }

  // ---- supplier ------------------------------------------------------------
  if (sub === "supplier") {
    const [action, ...supplierRest] = rest;
    if (action === "list") {
      try {
        const overview = await ns<OverviewData>("overview", act);
        const items = overview.suppliers.map((s) => [
          emoji(s.autoPay ? "repeat" : "bust_in_silhouette"),
          txt("  " + s.name + (s.autoPay ? "  (auto-pay enabled)" : "")),
        ]);
        await client.chat.postEphemeral({
          channel: channelId,
          user: userId,
          text: "Suppliers",
          blocks: [
            richText([
              line([emoji("office"), txt("  Suppliers", { bold: true })]),
              ...(items.length > 0 ? [bullets(items)] : [line([txt("No suppliers yet.", { italic: true })])]),
            ]),
          ],
        });
      } catch (err) {
        await handleNsError(err, client, channelId, userId);
      }
    } else {
      await ephemeral(client, channelId, userId, "Usage: `/notslack supplier list`\nTo add a supplier, use the portal or ask the owner.");
    }
    return;
  }

  // ---- unknown subcommand --------------------------------------------------
  await ephemeral(
    client,
    channelId,
    userId,
    "Available commands: `pay`, `swap`, `pause`, `supplier list`, `overview`"
  );
});

// ---------------------------------------------------------------------------
// Pay modal submitted
// ---------------------------------------------------------------------------
app.view("ns_pay_submit", async ({ ack, view, body, client }) => {
  await ack();
  const { supplier, amount, token, reason, channelId } = readPaySubmission(view);
  const act = actor(body);

  try {
    const result = await ns<any>("requestPayment", act, {
      to: supplier,
      token,
      amount,
      reason,
      idempotencyKey: view.id,
    });
    await postPaymentCard(client, act, channelId, result, { channelId });
  } catch (err) {
    await handleNsError(err, client, channelId, body.user.id);
  }
});

// ---------------------------------------------------------------------------
// Swap modal submitted
// ---------------------------------------------------------------------------
app.view("ns_swap_submit", async ({ ack, view, body, client }) => {
  await ack();
  const { fromToken, toToken, amount, reason, channelId } = readSwapSubmission(view);
  const act = actor(body);

  try {
    const result = await ns<any>("swap", act, {
      tokenIn: fromToken,
      tokenOut: toToken,
      amountIn: amount,
      reason,
      idempotencyKey: view.id,
    });
    await postSwapCard(client, act, channelId, result, fromToken, toToken, amount);
  } catch (err) {
    await handleNsError(err, client, channelId, body.user.id);
  }
});

// ---------------------------------------------------------------------------
// Veto / reject reason modals submitted
// ---------------------------------------------------------------------------
app.view("ns_veto_confirm", async ({ ack, view, body, client }) => {
  await ack();
  const { requestId, reason } = readVetoSubmission(view);
  const act = actor(body);
  const channelId = getChannel(act.teamId, "ns-approvals") ?? body.user.id;

  try {
    await ns("veto", act, { requestId, reason });
    await ephemeral(client, channelId, act.userId, `🚫 Vetoed request \`${requestId.slice(0, 8)}…\``);
  } catch (err) {
    await handleNsError(err, client, channelId, act.userId);
  }
});

app.view("ns_reject_confirm", async ({ ack, view, body, client }) => {
  await ack();
  const { requestId, reason } = readVetoSubmission(view);
  const act = actor(body);
  const channelId = getChannel(act.teamId, "ns-approvals") ?? body.user.id;

  try {
    await ns("reject", act, { requestId, reason });
    await ephemeral(client, channelId, act.userId, `❌ Rejected request \`${requestId.slice(0, 8)}…\``);
  } catch (err) {
    await handleNsError(err, client, channelId, act.userId);
  }
});

// ---------------------------------------------------------------------------
// Block actions
// ---------------------------------------------------------------------------

// Approve button
app.action("ns_approve", async ({ ack, body, client }) => {
  await ack();
  const requestId = (body as any).actions[0].value as string;
  const act = actor(body);
  const channelId = (body as any).channel?.id ?? getChannel(act.teamId, "ns-approvals") ?? act.userId;

  try {
    await ns("approve", act, { requestId });
    // Card will be edited in place by BullMQ worker when COMPLETED event arrives.
    // Show an ephemeral ack so the approver knows it went through.
    await ephemeral(client, channelId, act.userId, `✅ Approved — executing on-chain. Card will update when confirmed.`);
  } catch (err) {
    await handleNsError(err, client, channelId, act.userId);
  }
});

// Reject button — open reason modal
app.action("ns_reject", async ({ ack, body, client }) => {
  await ack();
  const action = (body as any).actions[0];
  const requestId = action.value as string;
  const act = actor(body);

  // We need a bit of context for the modal label — try to get it from the card text
  const cardText = (body as any).message?.text ?? "this request";

  try {
    await client.views.open({
      trigger_id: (body as any).trigger_id,
      view: buildVetoModal({
        requestId,
        amount: cardText,
        label: "Reject",
        action: "ns_reject_confirm",
      }),
    });
  } catch (err) {
    console.error("views.open reject modal failed:", err);
  }
});

// Veto button — open reason modal
app.action("ns_veto", async ({ ack, body, client }) => {
  await ack();
  const action = (body as any).actions[0];
  const requestId = action.value as string;
  const act = actor(body);
  const cardText = (body as any).message?.text ?? "this request";

  try {
    await client.views.open({
      trigger_id: (body as any).trigger_id,
      view: buildVetoModal({
        requestId,
        amount: cardText,
        label: "Veto",
        action: "ns_veto_confirm",
      }),
    });
  } catch (err) {
    console.error("views.open veto modal failed:", err);
  }
});

// Release button (owner, after veto window)
app.action("ns_release", async ({ ack, body, client }) => {
  await ack();
  const requestId = (body as any).actions[0].value as string;
  const act = actor(body);
  const channelId = (body as any).channel?.id ?? act.userId;

  try {
    await ns("releaseTx", act, { requestId });
    await ephemeral(client, channelId, act.userId, `🔓 Released — executing on-chain. Card will update when confirmed.`);
  } catch (err) {
    await handleNsError(err, client, channelId, act.userId);
  }
});

// Owner cancel button
app.action("ns_owner_cancel", async ({ ack, body, client }) => {
  await ack();
  const requestId = (body as any).actions[0].value as string;
  const act = actor(body);
  const channelId = (body as any).channel?.id ?? act.userId;

  try {
    await ns("ownerCancelTx", act, { requestId });
    await ephemeral(client, channelId, act.userId, `🗑 Request cancelled.`);
  } catch (err) {
    await handleNsError(err, client, channelId, act.userId);
  }
});

// Pause from Home tab
app.action("ns_pause_home", async ({ ack, body, client }) => {
  await ack();
  const act = actor(body);
  const userId = act.userId;

  try {
    await ns("pause", act, {});
    const alertsChannel = getChannel(act.teamId, "ns-alerts");
    if (alertsChannel) {
      await client.chat.postMessage({
        channel: alertsChannel,
        text: `⛔ *Treasury paused* by <@${userId}> via App Home`,
      });
    }
    // Refresh the Home tab
    const overview = await ns<OverviewData>("overview", act);
    await client.views.publish({
      user_id: userId,
      view: { type: "home", blocks: buildOverviewBlocks(overview) },
    });
  } catch (err) {
    console.error("pause from home failed:", err);
  }
});

// ---------------------------------------------------------------------------
// Natural language agent — @mention in channels and DMs
// ---------------------------------------------------------------------------

/**
 * Handle a message through the NL agent and post the result back.
 * `channelId` is where to reply, `userId` for ephemeral fallback.
 * `threadTs` keeps the reply in-thread when already threaded.
 */
async function handleAgentMessage(
  client: any,
  act: Actor,
  channelId: string,
  threadTs: string | undefined,
  userText: string
) {
  // Optimistically fetch context so Claude can answer balance/supplier questions
  // without a redundant overview round-trip.
  let context;
  try {
    context = await ns<OverviewData>("overview", act);
  } catch {
    // If overview fails (workspace not linked, etc.) we still try — Claude will
    // call the overview tool itself if needed.
  }

  const result = await runAgent(userText, act, context);

  if (!result.ok) {
    await client.chat.postEphemeral({
      channel: channelId,
      user: act.userId,
      text: `⚠️ ${result.error}`,
    });
    return;
  }

  // If the agent submitted a payment/swap, post the approval card too.
  // The result text will mention it, but we also want the interactive card.
  // For now we surface the text reply; card posting happens inside tool calls
  // when invoked from slash commands. For NL we just show the text reply.
  await client.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text: result.text,
    mrkdwn: true,
  });
}

// @mention in any channel
app.event("app_mention", async ({ event, client }) => {
  const e = event as any;
  const teamId = e.team ?? "";
  const userId = e.user ?? "";
  const channelId = e.channel ?? "";
  const threadTs: string | undefined = e.thread_ts ?? e.ts;

  // Strip the bot mention prefix (<@BOTID> ...) from the message text
  const rawText: string = e.text ?? "";
  const userText = rawText.replace(/^<@[A-Z0-9]+>\s*/, "").trim();

  if (!userText) return;

  const act: Actor = { kind: "slack", teamId, userId };
  await handleAgentMessage(client, act, channelId, threadTs, userText);
});

// Direct messages (the bot is a 1:1 DM partner)
app.message(async ({ message, client }) => {
  const m = message as any;
  // Only handle plain user messages; skip bot messages, subtypes, etc.
  if (m.subtype || m.bot_id) return;

  const teamId = m.team ?? "";
  const userId = m.user ?? "";
  const channelId = m.channel ?? "";
  const userText: string = m.text ?? "";

  if (!userText.trim()) return;

  // Only handle DMs (channel_type === "im")
  if (m.channel_type !== "im") return;

  const act: Actor = { kind: "slack", teamId, userId };
  await handleAgentMessage(client, act, channelId, undefined, userText);
});

// ---------------------------------------------------------------------------
// Post helpers — payment and swap cards
// ---------------------------------------------------------------------------

async function postPaymentCard(
  client: any,
  act: Actor,
  channelId: string,
  result: any,
  meta: { channelId: string }
) {
  const req = result.request;
  const approvalsChannelId = approvalsChannel(act.teamId, meta.channelId);

  // Render the PNG card and upload it
  try {
    const png = await renderPaymentCard({
      supplierName: req.supplier ?? "Supplier",
      amount: req.amount,
      token: req.token,
      network: "Base Sepolia",
      requestId: req.id,
      next: result.next ?? "",
    });
    await client.filesUploadV2({
      channel_id: approvalsChannelId,
      filename: `payment-${req.id}.png`,
      file: png,
    });
    // Brief pause so the image lands before the action buttons
    await new Promise((r) => setTimeout(r, 1200));
  } catch (err) {
    console.error("payment card render failed, posting blocks only:", err);
  }

  const cardInput: ApprovalCardInput = {
    requestId: req.id,
    fn: req.fn ?? "pay",
    status: req.status as RequestStatus,
    amount: `${req.amount} ${req.token}`,
    supplier: req.supplier,
    reason: req.reason,
    next: result.next ?? "",
    releaseAt: req.release_at ?? undefined,
  };

  const posted = await client.chat.postMessage({
    channel: approvalsChannelId,
    text: `Payment request: ${req.amount} ${req.token} → ${req.supplier}`,
    blocks: buildApprovalCard(cardInput),
  });

  if (posted.ts) saveMessage(req.id, act.teamId, approvalsChannelId, posted.ts as string);
}

async function postSwapCard(
  client: any,
  act: Actor,
  channelId: string,
  result: any,
  fromToken: string,
  toToken: string,
  amountIn: string
) {
  const req = result.request;
  const approvalsChannelId = approvalsChannel(act.teamId, channelId);
  const amountOut = req.amount ?? "?";

  try {
    const png = await renderSwapCard({
      fromToken,
      toToken,
      amountIn,
      amountOut,
      requestId: req.id,
      next: result.next ?? "",
    });
    await client.filesUploadV2({
      channel_id: approvalsChannelId,
      filename: `swap-${req.id}.png`,
      file: png,
    });
    await new Promise((r) => setTimeout(r, 1200));
  } catch (err) {
    console.error("swap card render failed, posting blocks only:", err);
  }

  const cardInput: ApprovalCardInput = {
    requestId: req.id,
    fn: req.fn ?? "swap",
    status: req.status as RequestStatus,
    amount: `${amountIn} ${fromToken} → ${amountOut} ${toToken}`,
    next: result.next ?? "",
    releaseAt: req.release_at ?? undefined,
  };

  const posted = await client.chat.postMessage({
    channel: approvalsChannelId,
    text: `Swap request: ${amountIn} ${fromToken} → ${amountOut} ${toToken}`,
    blocks: buildApprovalCard(cardInput),
  });

  if (posted.ts) saveMessage(req.id, act.teamId, approvalsChannelId, posted.ts as string);
}

// ---------------------------------------------------------------------------
// BullMQ worker — consumes notslack-slack-updates, edits cards in place
// ---------------------------------------------------------------------------
const worker = new Worker(
  "notslack-slack-updates",
  async (job) => {
    const data = job.data as {
      requestId: string;
      businessId: string;
      fn: string;
      status: "COMPLETED" | "FAILED" | "CANCELLED";
      txId?: string;
      txHash?: string;
      error?: string;
      swap?: { amountIn: string; amountOut: string };
    };

    const msg = getMessage(data.requestId);
    if (!msg) {
      console.warn(`BullMQ: no stored message for requestId ${data.requestId}`);
      return;
    }

    // We need a client for the right workspace — look up the bot token by teamId.
    // The team is not in the BullMQ event, so we look up by channelId → teamId
    // via SQLite. For now we fall back to the env token (single-workspace).
    const botToken = process.env.SLACK_BOT_TOKEN!;
    const { WebClient } = await import("@slack/web-api");
    const client = new WebClient(botToken);

    const updatedCard: ApprovalCardInput = {
      requestId: data.requestId,
      fn: data.fn,
      status: data.status as RequestStatus,
      amount: data.swap
        ? `${data.swap.amountIn} → ${data.swap.amountOut}`
        : "see card",
      next: data.status === "COMPLETED"
        ? `✅ Completed · tx ${data.txId}`
        : data.status === "FAILED"
        ? `❌ Failed: ${data.error ?? "unknown error"}`
        : `⛔ Cancelled`,
      txHash: data.txHash,
      error: data.error,
    };

    try {
      await client.chat.update({
        channel: msg.channelId,
        ts: msg.ts,
        text: `Request ${data.requestId.slice(0, 8)}… — ${data.status}`,
        blocks: buildApprovalCard(updatedCard),
      });
    } catch (err: any) {
      console.error("chat.update failed:", err?.data?.error ?? err);
    }

    // Post a one-liner to #ns-treasury on completed payments/swaps
    if (data.status === "COMPLETED" && (data.fn.includes("pay") || data.fn.includes("swap"))) {
      const treasuryChannel = getChannel(msg.teamId, "ns-treasury");
      if (treasuryChannel) {
        const basescan = data.txHash
          ? ` · <https://sepolia.basescan.org/tx/${data.txHash}|Basescan ↗>`
          : "";
        await client.chat.postMessage({
          channel: treasuryChannel,
          text: `✅ ${data.fn} \`${data.requestId.slice(0, 8)}…\` completed${basescan}`,
        });
      }
    }
  },
  {
    connection: { url: REDIS_URL },
    // At-least-once delivery — dedupe on jobId (requestId.status)
  }
);

worker.on("failed", (job, err) => {
  console.error(`BullMQ job ${job?.id} failed:`, err);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
(async () => {
  await app.start();
  console.log("⚡️ notSlack Slack app running (Socket Mode)");

  // Health endpoint — keeps Render (or any host) alive and lets us ping before a demo
  const port = Number(process.env.PORT) || 3001;
  createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("notslack-slack ok\n");
  }).listen(port, () => console.log(`🩺 health check on :${port}`));
})();
