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
app.event("app_mention", async ({ event, say }) => {
  const text = event.text ?? "";
  console.log("📣 mention:", text);

  const result = await runAgent(text);

  // --- plain text reply ---
  if (result.type === "text") {
    await say({ thread_ts: event.ts, text: result.text });
    return;
  }

  // --- READ: show a balances card ---
  if (result.type === "balances") {
    const lines = result.balances
      .map((b) => `• *${b.amount.toLocaleString()} ${b.token}* on ${b.chain}`)
      .join("\n");
    await say({
      thread_ts: event.ts,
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
    await say({
      thread_ts: event.ts,
      text: result.preview,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*🔔 Payment request*\n${result.preview}\n_Gas: sponsored (mock)_`,
          },
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Approve" },
              style: "primary",
              action_id: "approve_payment",
              value: tx.id, // <- carry the tx id to the button handler
            },
            {
              type: "button",
              text: { type: "plain_text", text: "Reject" },
              style: "danger",
              action_id: "reject_payment",
              value: tx.id,
            },
          ],
        },
      ],
    });
  }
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
