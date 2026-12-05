/**
 * app.ts — a MINIMAL Slack Bolt bot for learning.
 *
 * It does three things, which together teach the whole Bolt mental model:
 *   1. Listens for an @mention and replies            (app.event)
 *   2. Replies to a DM / message containing "hello"   (app.message)
 *   3. Posts a button, and reacts when you click it   (app.action)
 *
 * It runs in SOCKET MODE: your laptop opens a secure WebSocket to Slack,
 * so you need NO public URL / ngrok / server. Just `npm run dev`.
 */

import "dotenv/config";
import boltPkg from "@slack/bolt";
const { App } = boltPkg;

// -- sanity check on env ----------------------------------------------------
const { SLACK_BOT_TOKEN, SLACK_APP_TOKEN } = process.env;
if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN) {
  console.error(
    "❌ Missing tokens. Copy .env.example to .env and fill in SLACK_BOT_TOKEN (xoxb-) and SLACK_APP_TOKEN (xapp-). See README.md."
  );
  process.exit(1);
}

// -- create the app ---------------------------------------------------------
const app = new App({
  token: SLACK_BOT_TOKEN, // xoxb- : lets the bot act (post messages, etc.)
  appToken: SLACK_APP_TOKEN, // xapp- : opens the Socket Mode connection
  socketMode: true, // no public URL needed
});

// ---------------------------------------------------------------------------
// 1. @mention  ->  reply in a thread, and show a button
//    Fires when someone types "@YourBot ..." in a channel the bot is in.
// ---------------------------------------------------------------------------
app.event("app_mention", async ({ event, say }) => {
  console.log("📣 app_mention from", event.user, ":", event.text);
  await say({
    thread_ts: event.ts, // reply in a thread off their message
    text: `Hi <@${event.user}>! You said: "${event.text}"`,
    blocks: [
      {
        type: "section",
        text: { type: "mrkdwn", text: `Hi <@${event.user}>! 👋 Try the button:` },
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "Click me" },
            style: "primary",
            action_id: "demo_button", // <- matches app.action below
            value: "hello-from-button",
          },
        ],
      },
    ],
  });
});

// ---------------------------------------------------------------------------
// 2. message containing "hello"  ->  reply
//    Fires on messages the bot can see (DMs, or channels it's in).
// ---------------------------------------------------------------------------
app.message("hello", async ({ message, say }) => {
  // message.user exists on normal user messages
  const user = (message as any).user;
  console.log("💬 heard 'hello' from", user);
  await say(`Hey <@${user}> 👋 Bolt is listening.`);
});

// ---------------------------------------------------------------------------
// 3. button click  ->  acknowledge + respond
//    IMPORTANT: you MUST call ack() within 3 seconds or Slack shows an error.
// ---------------------------------------------------------------------------
app.action("demo_button", async ({ ack, body, say }) => {
  await ack(); // tell Slack "got it" immediately
  const user = (body as any).user?.id;
  console.log("🖱️  button clicked by", user);
  await say(`✅ <@${user}> clicked the button! (This is where real logic would run.)`);
});

// -- start ------------------------------------------------------------------
(async () => {
  await app.start();
  console.log("⚡️ Slack Bolt app is running (Socket Mode). Say hi to your bot!");
})();
