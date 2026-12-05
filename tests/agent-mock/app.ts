/**
 * app.ts — the Slack front door. Real Bolt (Socket Mode).
 *
 * THE CONNECTION to the agent is just imports + function calls:
 *   runAgent(text)      -> decide + read, or "needs approval"
 *   approveAction(id)   -> finish an approved action (resume)
 *   rejectAction(id)    -> cancel
 *
 * Slack knows nothing about LangGraph; the agent knows nothing about Slack.
 */

import "dotenv/config";
import boltPkg from "@slack/bolt";
const { App } = boltPkg;

import { runAgent, approveAction, rejectAction } from "./agent/graph.js";
import { createPayment } from "./backend/treasury.js";

const { SLACK_BOT_TOKEN, SLACK_APP_TOKEN } = process.env;
if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN) {
  console.error("❌ Missing SLACK_BOT_TOKEN / SLACK_APP_TOKEN in .env");
  process.exit(1);
}

const app = new App({
  token: SLACK_BOT_TOKEN,
  appToken: SLACK_APP_TOKEN,
  socketMode: true,
});

// ---------------------------------------------------------------------------
// @mention -> run the agent -> show the right thing
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Shared: run the agent on some text, then render the result into Slack.
// Used by BOTH the @mention handler (channels) and the DM handler.
//   `say` posts the reply; `threadTs` threads it (channels) or is undefined (DMs).
// ---------------------------------------------------------------------------
async function handleUserText(
  text: string,
  say: (msg: any) => Promise<any>,
  threadTs?: string
) {
  const result = await runAgent(text);

  // --- plain text reply ---
  if (result.type === "text") {
    await say({ thread_ts: threadTs, text: result.text });
    return;
  }

  // --- READ: show a balances card ---
  if (result.type === "balances") {
    const lines = result.balances
      .map((b) => `• *${b.amount.toLocaleString()} ${b.token}* on ${b.chain}`)
      .join("\n");
    await say({
      thread_ts: threadTs,
      text: "Treasury balances",
      blocks: [
        {
          type: "section",
          text: { type: "mrkdwn", text: `*💰 Treasury balances*\n${lines}` },
        },
      ],
    });
    return;
  }

  // --- ACTION: create pending tx + show Approve/Reject card ---
  if (result.type === "needs_approval") {
    // create the pending tx now so the buttons have an id to act on
    const tx = await createPayment(result.args);
    const { recipient, amount, token } = result.args;
    await say({
      thread_ts: threadTs,
      text: result.preview, // fallback for notifications / screen readers
      blocks: [
        {
          type: "header",
          text: { type: "plain_text", text: "💸 Payment Request", emoji: true },
        },
        {
          type: "section",
          fields: [
            { type: "mrkdwn", text: "*From*" },
            { type: "mrkdwn", text: "*To*" },
            { type: "mrkdwn", text: "🏦 Treasury" },
            { type: "mrkdwn", text: `${recipient}` },
            { type: "mrkdwn", text: "*Amount*" },
            { type: "mrkdwn", text: "*Network*" },
            { type: "mrkdwn", text: `*${amount.toLocaleString()} ${token}*` },
            { type: "mrkdwn", text: "Base" },
          ],
        },
        {
          type: "context",
          elements: [
            {
              type: "mrkdwn",
              text: `⛽ Gas sponsored · ⚡ ~2s · 🧪 mock · \`${tx.id}\``,
            },
          ],
        },
        { type: "divider" },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Approve Payment", emoji: true },
              style: "primary",
              action_id: "approve_payment",
              value: tx.id, // <- carry the tx id to the button handler
              confirm: {
                title: { type: "plain_text", text: "Confirm payment" },
                text: {
                  type: "mrkdwn",
                  text: `Send *${amount.toLocaleString()} ${token}* to ${recipient}?`,
                },
                confirm: { type: "plain_text", text: "Approve Payment" },
                deny: { type: "plain_text", text: "Cancel" },
              },
            },
            {
              type: "button",
              text: { type: "plain_text", text: "Cancel", emoji: true },
              style: "danger",
              action_id: "reject_payment",
              value: tx.id,
            },
          ],
        },
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// @mention in a channel -> run the agent (reply threaded)
// ---------------------------------------------------------------------------
app.event("app_mention", async ({ event, say }) => {
  const text = event.text ?? "";
  console.log("📣 mention:", text);
  await handleUserText(text, say, event.ts);
});

// ---------------------------------------------------------------------------
// Direct message to the bot -> run the agent (no @mention needed, no thread)
// Only react to real user DMs: channel_type "im", and ignore the bot's own
// messages / edits / other subtypes (which have a `subtype` or `bot_id`).
// ---------------------------------------------------------------------------
app.message(async ({ message, say }) => {
  const m = message as any;
  if (m.channel_type !== "im") return; // DMs only
  if (m.subtype || m.bot_id) return; // ignore non-user / bot messages
  const text = m.text ?? "";
  console.log("💬 DM:", text);
  await handleUserText(text, say);
});


// ---------------------------------------------------------------------------
// Approve button -> resume the action (mock "execute")
// ---------------------------------------------------------------------------
app.action("approve_payment", async ({ ack, body, client }) => {
  await ack();
  const action = (body as any).actions[0];
  const txId = action.value;
  const tx = await approveAction(txId);

  const channel = (body as any).channel?.id;
  const ts = (body as any).message?.ts;
  await client.chat.update({
    channel,
    ts,
    text: "Payment executed",
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: tx
            ? `✅ *Executed (mock)*\n${tx.summary}\n_This is where the real Uniswap swap would fire._`
            : "⚠️ Could not find that request.",
        },
      },
    ],
  });
});

// ---------------------------------------------------------------------------
// Reject button -> cancel
// ---------------------------------------------------------------------------
app.action("reject_payment", async ({ ack, body, client }) => {
  await ack();
  const action = (body as any).actions[0];
  const txId = action.value;
  await rejectAction(txId);

  const channel = (body as any).channel?.id;
  const ts = (body as any).message?.ts;
  await client.chat.update({
    channel,
    ts,
    text: "Payment rejected",
    blocks: [
      {
        type: "section",
        text: { type: "mrkdwn", text: "❌ *Rejected.* No funds moved." },
      },
    ],
  });
});

(async () => {
  await app.start();
  console.log("⚡️ agent-mock running (Socket Mode). Mention your bot!");
})();
