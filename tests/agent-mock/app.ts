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
import { createPayment, createSwap, quoteSwap, fmtAmount } from "./backend/treasury.js";
import { renderPaymentCard } from "./card/render.js";
import { buildSwapModal, readSwapSubmission } from "./modal/swap-modal.js";
import { richText, line, bullets, txt, emoji } from "./ui/rich.js";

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
): Promise<void> {
  const result = await runAgent(text);

  // --- plain text reply ---
  if (result.type === "text") {
    await say({ thread_ts: threadTs, text: result.text });
    return;
  }

  // --- READ: show a balances card ---
  if (result.type === "balances") {
    const items = result.balances.map((b) => [
      txt(`${b.amount.toLocaleString()} ${b.token}`, { bold: true }),
      txt(` on ${b.chain}`),
    ]);
    const chains = new Set(result.balances.map((b) => b.chain)).size;
    await say({
      thread_ts: threadTs,
      text: "Treasury balances",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "💰 Treasury balances", emoji: true } },
        { type: "context", elements: [{ type: "mrkdwn", text: `Across *${chains}* chains · updated just now` }] },
        { type: "divider" },
        richText([bullets(items)]),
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
    const items = result.txs.map((t) => [
      emoji(t.kind === "swap" ? "arrows_counterclockwise" : "money_with_wings"),
      txt(` ${t.summary}  `),
      txt(t.id, { code: true }),
    ]);
    await say({
      thread_ts: threadTs,
      text: "Pending transactions",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "⏳ Pending", emoji: true } },
        { type: "context", elements: [{ type: "mrkdwn", text: `*${result.txs.length}* awaiting approval` }] },
        { type: "divider" },
        richText([bullets(items)]),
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
    const statusEmoji = (s: string) =>
      s === "executed" ? "white_check_mark" : s === "rejected" ? "x" : "hourglass_flowing_sand";
    const items = result.txs.map((t) => [
      emoji(statusEmoji(t.status)),
      txt(` ${t.summary}  `),
      txt(t.createdAt, { italic: true }),
    ]);
    await say({
      thread_ts: threadTs,
      text: "Transaction history",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "📜 Transaction history", emoji: true } },
        { type: "context", elements: [{ type: "mrkdwn", text: `${result.txs.length} past transaction${result.txs.length === 1 ? "" : "s"}` }] },
        { type: "divider" },
        richText([bullets(items)]),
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

  // --- ACTION: swap -> post an "Open swap" button that opens the modal ---
  // A chat message (app_mention / message.im) is an EVENT, so it has no
  // trigger_id — and views.open REQUIRES one. A button click IS an interaction
  // and carries a trigger_id, so we bridge through a button. The parsed pre-fill
  // rides along in the button's value.
  if (result.type === "needs_swap") {
    const { fromToken, toToken, amount } = result.args;
    // bare "swap" has no amount yet — don't show "~0", just name the pair.
    const sellLine =
      amount > 0
        ? [txt("Sell "), txt(`~${amount} ${fromToken}`, { bold: true }), txt("  →  Buy "), txt(toToken, { bold: true })]
        : [txt("Swap "), txt(fromToken, { bold: true }), txt("  →  "), txt(toToken, { bold: true }), txt("  (enter amount next)", { italic: true })];
    await say({
      thread_ts: threadTs,
      text: "Ready to swap",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "🔄 Swap request", emoji: true } },
        { type: "context", elements: [{ type: "mrkdwn", text: "Review the details, then approve to run" }] },
        { type: "divider" },
        richText([line(sellLine)]),
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Open swap", emoji: true },
              style: "primary",
              action_id: "open_swap_modal",
              value: JSON.stringify({ fromToken, toToken, amount, channelId, threadTs }),
            },
          ],
        },
      ],
    });
    return undefined;
  }

  return undefined;
}

// Post the swap confirmation (rich_text card) + Approve/Cancel. Called AFTER the
// modal is submitted (we now have confirmed from/to/amount).
async function postSwapCard(
  client: any,
  channelId: string,
  threadTs: string | undefined,
  args: { fromToken: string; toToken: string; amount: number }
) {
  const { fromToken, toToken, amount } = args;
  const quote = quoteSwap(fromToken, toToken, amount);
  const tx = await createSwap(args);
  const rate = fmtAmount(quote / (amount || 1));

  await client.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text: `Swap ${fmtAmount(amount)} ${fromToken} → ~${fmtAmount(quote)} ${toToken}`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: "🔄 Swap request", emoji: true } },
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: `⛽ Gas sponsored · est. ~2s · mock quote \`${tx.id}\`` }],
      },
      { type: "divider" },
      richText([
        bullets([
          [txt("Sell   "), txt(`${fmtAmount(amount)} ${fromToken}`, { bold: true })],
          [txt("Buy    "), txt(`~${fmtAmount(quote)} ${toToken}`, { bold: true })],
        ]),
        line([txt("Rate   ", { italic: true }), txt(`1 ${fromToken} ≈ ${rate} ${toToken}`, { code: true })]),
      ]),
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
              title: { type: "plain_text", text: "Confirm swap" },
              text: {
                type: "mrkdwn",
                text: `Swap *${fmtAmount(amount)} ${fromToken}* for ~*${fmtAmount(quote)} ${toToken}*?`,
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
  const raw = event.text ?? "";
  // The bot's own mention leads an app_mention (e.g. "<@BOT> pay <@Rahul> 2 usdc").
  // Strip that leading mention so the FIRST remaining <@...> is the real
  // recipient, not the bot.
  const text = raw.replace(/^\s*<@[A-Z0-9]+>\s*/i, "");
  console.log("📣 mention:", text);
  // Reply inline in the channel (no thread). Pass event.ts as the 5th arg later
  // if/when a specific response should be threaded.
  await handleUserText(text, say, client, event.channel);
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
// "Open swap" button -> NOW we have a trigger_id, so open the modal (pre-filled)
// ---------------------------------------------------------------------------
app.action("open_swap_modal", async ({ ack, body, client, action }) => {
  await ack();
  const triggerId = (body as any).trigger_id;
  const prefill = JSON.parse((action as any).value || "{}");
  try {
    await client.views.open({
      trigger_id: triggerId,
      view: buildSwapModal({
        fromToken: prefill.fromToken,
        toToken: prefill.toToken,
        amount: prefill.amount,
        channelId: prefill.channelId,
        threadTs: prefill.threadTs,
      }),
    });
  } catch (err) {
    console.error("views.open failed:", (err as any)?.data?.error ?? err);
  }
});

// ---------------------------------------------------------------------------
// Swap modal submitted -> read values, post the swap card + Approve/Cancel
// ---------------------------------------------------------------------------
app.view("swap_submit", async ({ ack, view, client }) => {
  await ack(); // closes the modal
  const { fromToken, toToken, amount, channelId, threadTs } = readSwapSubmission(view);
  console.log("🔄 swap submitted:", amount, fromToken, "→", toToken);
  await postSwapCard(client, channelId, threadTs, { fromToken, toToken, amount });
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
    text: tx ? `Executed (mock): ${tx.summary}` : "Could not find that request.",
    blocks: tx
      ? [
          richText([
            line([emoji("white_check_mark"), txt(" Executed ", { bold: true }), txt("(mock)")]),
            line([txt(tx.summary, { bold: true })]),
            line([txt("This is where the real Uniswap swap would fire.", { italic: true })]),
          ]),
        ]
      : [richText([line([emoji("warning"), txt(" Could not find that request.")])])],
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
    text: "Rejected. No funds moved.",
    blocks: [
      richText([
        line([emoji("x"), txt(" Rejected.", { bold: true }), txt(" No funds moved.")]),
      ]),
    ],
  });
});

(async () => {
  await app.start();
  console.log("⚡️ agent-mock running (Socket Mode). Mention your bot!");

  // Tiny HTTP health endpoint so hosts like Render can run this as a "web
  // service" (gives it a URL + a port to bind). Socket Mode itself needs no
  // port; this is purely so the platform keeps the process up and lets us
  // ping it to keep it warm before a demo.
  const port = Number(process.env.PORT) || 3000;
  const { createServer } = await import("node:http");
  createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("agent-mock ok\n");
  }).listen(port, () => console.log(`🩺 health endpoint on :${port}`));
})();
