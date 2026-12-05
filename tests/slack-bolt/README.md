# slack-bolt tryouts — a minimal bot to learn Slack Bolt

A tiny **Socket Mode** bot that: replies to an `@mention`, replies to "hello", and
shows a button it reacts to. No public URL / ngrok needed.

The bot does three things so you feel the whole model:
`app.event` (mentions) · `app.message` (keywords) · `app.action` (buttons).

---

## Part A — set up the Slack app (web side, ~5 min)

> This is the part that isn't `npm install` — you register an app with Slack and
> get two tokens. Nothing is installed on your machine here.

1. Go to **https://api.slack.com/apps** → **Create New App** → **From scratch**.
   - Name it (e.g. "BoltTryout"), pick a workspace you can test in.
   - (No workspace? Create a free one at slack.com first — it's fine for dev.)

2. **Enable Socket Mode**
   - Left sidebar → **Socket Mode** → toggle **On**.
   - It prompts you to create an **App-Level Token** → give it the
     **`connections:write`** scope → **Generate**.
   - Copy that token (starts with **`xapp-`**) → this is `SLACK_APP_TOKEN`.

3. **Add Bot Token Scopes**
   - Left sidebar → **OAuth & Permissions** → scroll to **Scopes → Bot Token Scopes**.
   - Add: `app_mentions:read`, `chat:write`, `im:history`, `im:read`, `im:write`.

4. **Subscribe to events**
   - Left sidebar → **Event Subscriptions** → toggle **On**.
   - Under **Subscribe to bot events**, add: `app_mention` and `message.im`.
   - Save changes.

5. **Enable interactivity (for the button)**
   - Left sidebar → **Interactivity & Shortcuts** → toggle **On**.
   - (In Socket Mode you don't need a Request URL — the toggle is enough.)

6. **Install the app to your workspace**
   - Left sidebar → **Install App** → **Install to Workspace** → Allow.
   - Copy the **Bot User OAuth Token** (starts with **`xoxb-`**) → this is `SLACK_BOT_TOKEN`.

---

## Part B — run it locally

```bash
cd tests/slack-bolt
npm install

cp .env.example .env
# paste SLACK_BOT_TOKEN (xoxb-) and SLACK_APP_TOKEN (xapp-) into .env

npm run dev
```

You should see: `⚡️ Slack Bolt app is running (Socket Mode).`

---

## Part C — try it in Slack

1. **Invite the bot** to a channel: in any channel, type `/invite @BoltTryout`.
2. **Mention it**: `@BoltTryout hey there` → it replies in a thread + shows a button.
3. **Click the button** → it responds.
4. **DM it**: send `hello` in a direct message → it replies.

Watch your terminal — every event logs there too, so you can see what Slack sends.

---

## If something doesn't work

- **Bot doesn't respond to @mention** → did you `/invite` it to the channel? Did you
  add the `app_mention` event (step 4) and reinstall if you changed scopes?
- **DM "hello" ignored** → add `message.im` event + `im:history` scope, then reinstall.
- **"not_authed" / "invalid_auth"** → token typo in `.env` (xoxb vs xapp swapped?).
- **Changed scopes/events?** You must **reinstall** the app (step 6) for them to apply.
