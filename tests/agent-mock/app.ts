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
import { renderPaymentCard } from "./card/render.js";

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
//   say      -> posts a reply
//   client   -> Slack web client (needed to upload the card image + resolve names)
//   channelId-> where to upload the image file
//   threadTs -> threads the reply (channels) or undefined (DMs)
// ---------------------------------------------------------------------------
async function handleUserText(
  text: string,
  say: (msg: any) => Promise<any>,
  client: any,
  channelId: string,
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

  // --- READ: show pending transactions ---
  if (result.type === "pending") {
    if (result.txs.length === 0) {
      await say({ thread_ts: threadTs, text: "Nothing is pending — the queue is clear. ✅" });
      return;
    }
    const lines = result.txs
      .map((t) => `• ${t.kind === "swap" ? "🔄" : "💸"} *${t.summary}*  \`${t.id}\``)
      .join("\n");
    await say({
      thread_ts: threadTs,
      text: "Pending transactions",
      blocks: [
        {
          type: "section",
          text: { type: "mrkdwn", text: `*⏳ Pending — awaiting approval*\n${lines}` },
        },
      ],
    });
    return;
  }

  // --- READ: show transaction history ---
  if (result.type === "history") {
    if (result.txs.length === 0) {
      await say({ thread_ts: threadTs, text: "No past transactions yet." });
      return;
    }
    const icon = (s: string) => (s === "executed" ? "✅" : s === "rejected" ? "❌" : "⏳");
    const lines = result.txs
      .map((t) => `• ${icon(t.status)} *${t.summary}*  _${t.createdAt}_`)
      .join("\n");
    await say({
      thread_ts: threadTs,
      text: "Transaction history",
      blocks: [
        {
          type: "section",
          text: { type: "mrkdwn", text: `*📜 Transaction history*\n${lines}` },
        },
      ],
    });
    return;
  }

  // --- ACTION: premium card IMAGE (uploaded), then a buttons message ---
  if (result.type === "needs_approval") {
    const tx = await createPayment(result.args);
    const { recipient, amount, token } = result.args;

    // Resolve <@U..> to a display name for the image (image can't render mentions).
    const recipientLabel = await resolveName(client, recipient);

    // 1) render + upload the card image (posts as its own file message).
    //    filesUploadV2 resolves BEFORE Slack finishes sharing the file into the
    //    channel, so the buttons message (posted next) can race ahead of it.
    //    We settle briefly so the image lands first.
    try {
      const png = await renderPaymentCard({
        recipientLabel,
        amount,
        token,
        network: "Base",
        txId: tx.id,
      });
      await client.filesUploadV2({
        channel_id: channelId,
        thread_ts: threadTs,
        filename: `payment-${tx.id}.png`,
        file: png,
      });
      // let Slack actually post the file before we add the buttons below it
      await new Promise((r) => setTimeout(r, 1500));
    } catch (err) {
      console.error("card render/upload failed, buttons only:", err);
    }

    // 2) post the Approve/Cancel buttons as a short message right under it
    await say({
      thread_ts: threadTs,
      text: result.preview,
      blocks: [
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Approve", emoji: true },
              style: "primary",
              action_id: "approve_payment",
              value: tx.id,
              confirm: {
                title: { type: "plain_text", text: "Confirm payment" },
                text: {
                  type: "mrkdwn",
                  text: `Send *${amount.toLocaleString()} ${token}* to ${recipient}?`,
                },
                confirm: { type: "plain_text", text: "Approve" },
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

// Resolve a <@U...> mention (or plain string) to a human display name.
async function resolveName(client: any, recipient: string): Promise<string> {
  const m = recipient.match(/<@([A-Z0-9]+)>/i); // tolerate surrounding text
  if (!m) return recipient; // not a mention token — use as-is
  try {
    const res = await client.users.info({ user: m[1] });
    const p = res.user?.profile;
    const name = p?.display_name || p?.real_name || res.user?.real_name || res.user?.name;
    if (!name) return recipient;
    return name.startsWith("@") ? name : `@${name}`;
  } catch (err) {
    console.error("resolveName failed (need users:read scope?):", (err as any)?.data?.error ?? err);
    return recipient;
  }
}

// ---------------------------------------------------------------------------
// @mention in a channel -> run the agent (reply threaded)
// ---------------------------------------------------------------------------
app.event("app_mention", async ({ event, say, client }) => {
  const text = event.text ?? "";
  console.log("📣 mention:", text);
  await handleUserText(text, say, client, event.channel, event.ts);
});

// ---------------------------------------------------------------------------
// Direct message to the bot -> run the agent (no @mention needed, no thread)
// ---------------------------------------------------------------------------
app.message(async ({ message, say, client }) => {
  const m = message as any;
  if (m.channel_type !== "im") return; // DMs only
  if (m.subtype || m.bot_id) return; // ignore non-user / bot messages
  const text = m.text ?? "";
  console.log("💬 DM:", text);
  await handleUserText(text, say, client, m.channel);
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
