# notSlack Slack app

A Bolt (Socket Mode) app that puts the treasury in Slack. Architecture: [`architecture/slack-integration.md`](../../architecture/slack-integration.md).
Backend contract: [`architecture/slack-backend-handoff.md`](../../architecture/slack-backend-handoff.md).

## Run

```bash
npm install                      # at the repo root (Node >= 22.5; the store uses the built-in node:sqlite)
cd services/slack
cp .env.example .env             # fill in the keys listed in the file
npm start
```

1. Create the Slack app from [`slack-manifest.yaml`](./slack-manifest.yaml) (scopes, events, `/notslack`, Socket Mode).
2. Put `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET` and the backend's `ORCHESTRATOR_URL` / `ORCHESTRATOR_SHARED_SECRET` in `.env`.
3. In the portal (Setup → Slack → *Connect Slack*) the owner gets a one-time code. In Slack, as the owner: `/notslack connect NS-XXXX-XXXX`.
   The app binds the workspace, creates the `#ns-*` channels, links people by email and invites each to the channels their roles allow.
4. `/notslack help`.

## What lives where

| File | Role |
|---|---|
| `src/main.ts` | Commands, modals, card buttons, App Home, NL agent, `team_join`, BullMQ worker |
| `src/notslack.ts` | The only code that talks to the backend: `ns()` (as a Slack user) and `nsSlack()` (setup calls), HMAC-signed |
| `src/slack/provision.ts` | Connect, create channels, link by email, invite/kick by role |
| `src/roles.ts` | Role → channel matrix |
| `src/feed.ts` | Polls the backend and posts requests/transactions/activity/team changes to their channels |
| `src/cards/*` | Pure Block Kit builders (`approval`, `overview`, `fromRequest`) |
| `src/agent/*` | Claude tool-use agent; reads run, **writes wait for a Confirm click** |
| `src/store.ts` | This app's own SQLite (install, channels, card map, feed bookkeeping, pending confirmations) |

## Rules

- Identity is `{teamId, userId}` from the Slack payload, never message text. The backend enforces roles; this app only decides what to show.
- No keys here. Owner actions (release, cancel, suppliers, unpause, time lock) are signed by the backend with the owner's wallet.
- A 422 from the backend is a normal refusal: it is shown to the person who clicked, privately, with its plain-language reason.

## Test

```bash
npm test      # roles, cards, store, HMAC client
npm run typecheck
```

## The assistant (LangGraph + Claude)

`@notSlack` mentions and DMs go through a LangGraph workflow in `src/agent/`:

```
begin → router → agent ⇄ tools → finish
```

- **router** (small model, `GEMINI_ROUTER_MODEL`, default `gemini-3.5-flash-lite`) picks a specialist: `analyst` (questions, reports), `payments` (pay, swap), `approvals` (approve, reject, veto, release, cancel), `governance` (pause, unpause, suppliers), `chat`, or `all` for mixed requests.
- **agent** (`GEMINI_MODEL`, default `gemini-3.1-flash-lite`; if it errors or takes over 30 s the call is retried on `GEMINI_FALLBACK_MODEL`, default `gemini-3.5-flash`) sees only its specialist's tools, so a question can never move money.
- **tools** run reads at once. Every change passes `guard.ts` (supplier exists, amount is real and covered, request id is pending, addresses are valid; short ids are expanded) and becomes a Confirm card. Only the asker's click executes it, through the backend.
- **memory**: each DM or Slack thread keeps its last 12 turns in process, so follow-ups like "same for Beta" work. A restart starts fresh.

Needs `GEMINI_API_KEY` in `services/slack/.env` (never in `.env.example`; get one at aistudio.google.com/apikey). OpenAI and Claude also work: set `OPENAI_API_KEY` (models `OPENAI_MODEL`, `OPENAI_ROUTER_MODEL`) or `ANTHROPIC_API_KEY`, and choose with `LLM_PROVIDER=openai|gemini|anthropic` (with no choice, the first key found wins: Gemini, OpenAI, Claude). Answers take a few seconds to half a minute depending on Gemini load. `npm test -w @notslack/slack` runs the graph with scripted models, no API calls.

## Who gets tagged

When a request reaches PENDING (from Slack, the portal or an agent), the app replies in the card's thread with @mentions (`src/notify.ts`). A normal payment or swap tags the owner and the finance approvers (`FAST_APPROVER`), or guardians if neither is linked. A large payment or owner change is time-locked, so it tags the owner (to release) and the vetoers and guardians (to stop it). The requester is never tagged, and neither are people who are revoked or not yet linked to a Slack user. Each request is announced once. People are tagged by role, so set roles in the portal and make sure each person's portal email matches their Slack email.

## A member asks, the owner approves

Adding or removing a supplier, and unpausing, can only be done by the owner (their wallet signs it). A non-owner who asks for one, with `/notslack supplier add|remove` or in plain words to the assistant, creates a **proposal** (`src/proposals.ts`): a card in `#ns-approvals` with the owner tagged in its thread. The owner clicks **Approve & submit**, and the change goes through the backend as the owner, into the usual time lock and veto window. **Decline** closes it (the owner or the asker can decline). Proposals last 24 hours and are single use. Nothing happens on chain until the owner approves.

## The two portal agents, running in Slack

The portal's agents are identities with a wallet and an API key; this app is what makes them *act* in Slack.

| Agent | What it does in Slack | Needs |
|---|---|---|
| **Invoice Bot** | `/notslack invoice <pasted invoice>` (or `@notSlack invoice …`, or a DM starting with `invoice`). It reads the invoice, then pays it with auto-pay (small, auto-pay supplier, has an invoice number, within the auto cap) or sends it for approval, and replies as "Invoice Bot". The asker must be linked staff. | `INVOICE_BOT_KEY` |
| **Risk Agent** | Watches every pending request on each feed poll and flags supplier-list changes, large payments, unpauses and request bursts in `#ns-alerts`, tagging the owner and guardians. Flags only, unless `RISK_AUTO_VETO=1`: then a HIGH-risk time-locked request is vetoed with its own key. It never pauses by itself. | flagging: nothing; vetoing: `RISK_AGENT_KEY` |

Get each key in the portal: **Team → the agent → New API key** (it is shown once; the old key stops working). Put it in `services/slack/.env`, never in `.env.example`. Optional: `RISK_HIGH_AMOUNT` (default 10000).

## The agent roster (every workspace gets these)

`/notslack agents` lists them, with status and last run; the same roster is posted in `#ns-agents` when the workspace connects. Every agent posts under its own name and avatar.

| Agent | Kind | What it produces | Needs |
|---|---|---|---|
| Invoice Bot | on-chain (portal onboarding creates it) | pays or sends invoices for approval | `INVOICE_BOT_KEY` |
| Risk Agent | on-chain (portal onboarding creates it) | risk flags in `#ns-alerts`, optional veto | `RISK_AGENT_KEY` to veto |
| Recurring Bills | Slack | pays monthly bills on their day (`/notslack bill add <supplier> <amount> <token> <day>`) | `INVOICE_BOT_KEY` |
| Circuit Breaker | Slack | alert on 5 refused attempts in 10 min; pauses only if `CIRCUIT_BREAKER_AUTO_PAUSE=1` | `RISK_AGENT_KEY` to pause |
| Treasury Reporter | Slack | daily report in `#ns-treasury` (`REPORT_HOUR_UTC`, default 9), or `/notslack report` | nothing |
| Approval Reminder | Slack | nudges in the request's thread after `REMINDER_AFTER_MIN` (30), at most 3 times; tells the owner when a time lock ends | nothing |
| Cash-flow Forecaster | Slack | warns in `#ns-alerts` when pending requests and bills near a balance | nothing |
| Reconciler | Slack | flags completed payments without a transaction, stuck or reverted ones | nothing |

The portal's onboarding wizard already adds Invoice Bot and Risk Agent to every new business. The Slack agents need no wallet: they read the treasury as the owner's linked Slack identity (read-only) and are on from the first minute. The owner can switch any of them off with `/notslack agents off <name>`.
