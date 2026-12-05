# agent-mock — agent orchestration + Slack UX, with a mock backend

Build and *feel* the product with **no real money, no real LLM, no real swaps**.
Everything moving is real EXCEPT the backend (fake data) and the model (deterministic).

## The layers (and the seam to reality)

```
Slack (real Bolt)
   │  import + call  (this is "the connection")
   ▼
agent/graph.ts   ← agent brain: decide → read, or "needs approval"
   │
   ├─ agent/mock-model.ts   ← fake LLM (deterministic). SWAP for Claude later.
   ├─ agent/tools.ts        ← LangGraph tools (Zod) wrapping the backend
   ▼
backend/treasury.ts         ← MOCK data. SWAP for real Uniswap/DB later.
```

Two swap points are marked in the code:
- `mock-model.ts` → real `ChatAnthropic` later (nothing else changes).
- `backend/treasury.ts` → real Uniswap swap fires inside `approvePayment()` later.

## First slice: one READ + one ACTION

- **READ:** `@bot what's our balance?` → balances card.
- **ACTION:** `@bot pay @alice 500 USDC` → confirm card → **Approve** → "✅ executed (mock)"
  (Approve/Reject is the human-in-the-loop pause/resume.)

## Run

```bash
cd tests/tests/agent-mock
npm install

cp .env.example .env
# paste the SAME SLACK_BOT_TOKEN (xoxb-) and SLACK_APP_TOKEN (xapp-)
# from the NotSlackv1 app you already set up

npm run dev
```

Then in Slack (bot already invited to a channel):
- `@NotSlackv1 what's our treasury balance?`
- `@NotSlackv1 pay @alice 500 USDC` → click **Approve** or **Reject**

Watch the terminal for `📣 mention:` logs.

## Notes
- Fake data lives in memory and resets on restart.
- Only one Slack app can hold a Socket Mode connection at a time — if the old
  `slack-bolt` app is still running, stop it before `npm run dev` here.
