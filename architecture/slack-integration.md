# notSlack ⇄ Slack: integration architecture

> **Status: built.** The Slack app is `services/slack/` (see its README); the backend pieces (connect codes, linking by email, Slack reads, owner actions, feed) are in `services/orchestrator` and `packages/db` (migration 007). This document is the design it follows.

For whoever builds the Slack Bolt app. The portal stays the setup surface; Slack becomes the day-to-day surface.
Everything the portal can show or do has a home in the workspace. This doc says where, and which backend call
backs it.

## 0. Everything that exists and runs today (read this first)

notSlack is a treasury product: a business has an on-chain **account** (Bloxchain "gov") and a **vault**
(`BusinessTreasury`) on **Base Sepolia (chain 84532)**. People and AI agents request payments and swaps; the vault's
rules (supplier allowlist, per-token caps, daily limits, time locks, veto, pause) are enforced **by the contracts**.
The portal and Slack are two front ends over the same backend.

### Repo map

| Path | What it is | Who owns it |
|---|---|---|
| `contracts/` | Solidity: vault, factory, guard hook, pools. Already deployed (`contracts/deployments/84532.json`). | done |
| `packages/blox` | TypeScript SDK over the contracts: tx builders, readers, `labelTx`. | done |
| `packages/db` | Postgres schema (migrations 001–006) and typed queries. | done |
| `packages/shared` | HMAC request signing shared by services. | done |
| `services/orchestrator` | **The API Slack talks to.** Policy, requests, roles, portal API. | done |
| `services/signer` | Asks Privy to sign for members and agents. Never exposed. | done |
| `services/relayer` | Submits signed meta-transactions through a funded broadcaster. | done |
| `services/indexer` | Watches the chain, updates DB, writes the `chain_tx` ledger, pushes status events to Redis. | done |
| `services/e2e` | `dev-stack.ts` starts all four services; live test scripts. | done |
| `main/` | The Next.js **portal** (Privy login, setup wizard, dashboard, requests, transactions, team…). | done |
| `tests/dashboard/` | Oovia's Next.js scaffold with the Slack **"Add to Slack" OAuth callback** (`app/api/slack/callback`). | Slack side |
| `tests/slack-bolt/` | Bolt Socket Mode tryout. | Slack side |
| `services/slack/` | **The Slack app to be built** (layout in the handoff doc §9). | Slack side |

### Runtime map (what is running when the stack is up)

```
                          ┌────────────────── your laptop (dev) ──────────────────┐
 Slack workspace          │                                                        │
   │  Socket Mode         │  orchestrator :7400 ──► signer :7401 ──► Privy (cloud) │
   ▼                      │       │  ▲                                             │
 Slack app ──HTTPS+HMAC──►│  Cloudflare tunnel → https://<random>.trycloudflare.com│
 (services/slack)         │       ▼  │                                             │
   ▲                      │  relayer ─► Base Sepolia RPC ─► contracts              │
   │ BullMQ events        │  indexer ◄─ chain logs; writes DB + Redis events       │
   └──── Upstash Redis ◄──┴────────────────────────────────────────────────────────┘
                              Postgres = Supabase (project "notslack", ap-south-1)
```

| Component | Where | Notes |
|---|---|---|
| Orchestrator | `127.0.0.1:7400` (public via Cloudflare quick tunnel) | `GET /health`, `POST /v1/<action>`; every call HMAC-signed |
| Signer | `127.0.0.1:7401` | internal only, never tunnelled |
| Database | Supabase Postgres (session pooler) | RLS on; only the backend connects |
| Queue | Upstash Redis (`rediss://`, TLS) | BullMQ queue `notslack-slack-updates` |
| Chain | Base Sepolia | explorer `https://sepolia.basescan.org` |
| Wallets | Privy server wallets (members, agents) + owner embedded wallets | no raw keys in our DB |
| Tunnel URL | changes every time `cloudflared` restarts | the dev host re-sends it to the Slack side |

Contracts that matter (public, Base Sepolia): BusinessFactory `0xF2eB1BF57A4C9e589aDd50237eCF445C729669E5`,
TreasuryGuardHook `0x844895857149E9AC5Dd9D436659CF608280F90c0`, OpenUSD `0xdDEceb3220912d2cB1caF8b5EdC96b028B41AA55`,
USDC (Circle test) `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.

### Vocabulary

- **Business**: one company; has `gov` (account), `vault`, a Slack workspace (`slack_team_id`) and members.
- **Member**: a person with a Privy wallet and on-chain roles (requester, approver, guardian, vetoer…). Matched to a Slack user via `member.slack_user_id`.
- **Agent**: a non-human principal with its own wallet and an `nsk_…` API key. It calls the API directly. It does **not** act through Slack.
- **Request**: one payment/swap/settings change, with a UUID, a status and (if large or a settings change) a time lock + veto window.
- **Supplier**: a named, allowlisted payee. Everyone refers to suppliers by **name**; nobody types addresses.
- **Ledger (`chain_tx`)**: every on-chain tx of the business, tagged (`pay.request`, `set_recipient.release`, `gas.fund`…).

### What each side must provide before it works end to end

| Needs | Provided by |
|---|---|
| Running stack + tunnel + Redis + secrets | the backend host (see handoff doc §0) |
| A business with members matched to Slack users, workspace id bound | backend host, once the Slack side shares `T…`/`U…` ids |
| Bolt app, channels, cards, commands, event consumer | the Slack side |

---

## 1. The model in one picture

```
Slack workspace                        notSlack backend (127.0.0.1:7400, HMAC)                 chain
┌──────────────────┐   Bolt app       ┌───────────────────────────────────────┐
│ channels, App    │ ───────────────► │ Orchestrator  (policy, requests)      │ ─► Relayer ─► Base Sepolia
│ Home, slash cmds,│  actor:{slack}   │ Portal API    (reads, owner actions)  │
│ buttons, modals  │ ◄─────────────── │ Indexer+Ledger (chain_tx, audit)      │
└──────────────────┘  BullMQ events   └───────────────────────────────────────┘
                      notslack-slack-updates
```

Rules for the Bolt app:

1. **Slack never holds keys or talks to the chain.** It sends the *actor* (`{kind:"slack", teamId, userId}`) and the
   action; the Orchestrator resolves the member, checks on-chain roles and limits, and has the signer sign.
2. **Slack is a view + remote control.** All state lives in our DB/chain. Channels are renderings of it.
3. **Authorisation is the member's on-chain role, not the Slack channel.** A button click by someone without the
   role is refused by the Orchestrator and the app just shows the reason.
4. Calls are HMAC-signed (`AUTH_HEADER`, `signBody` in `@notslack/shared`), same as the portal BFF.

## 2. Workspace layout: portal page → Slack home

| Portal page | Slack home | Type | What lives there |
|---|---|---|---|
| Dashboard | **App Home tab** + `/notslack` | Home tab | Treasury balances, today's spend vs daily cap, pending approvals, paused/limits banner, latest 5 activity lines. Per-user: shows buttons only for actions the member's role allows. |
| Treasury | `#ns-treasury` | channel | Balances/limits digest (daily post + on change), deposit confirmations, swap results, pause/unpause notices. Slash: `/notslack balance`, `/notslack swap`. |
| Requests | `#ns-approvals` | channel (private) | One **card per request** with Approve / Reject / Veto buttons; the card edits in place as status changes (pending → approved → executing → paid / failed). Time-locked ones show countdown + Release / Cancel. |
| Transactions | `#ns-transactions` | channel | Read-only feed: one line per `chain_tx` row (tag chip, label, amount, status, Basescan link). Thread replies for status changes. |
| Suppliers | `#ns-suppliers` | channel | Supplier add/remove requests (24h lock), release reminders, auto-pay caps. Slash: `/notslack supplier add|list`. |
| Members | `#ns-team` | channel (private) | Joins, role changes, revokes, invite status. Admin modal for owner: invite, change roles. |
| Agents | `#ns-agents` + one **bot user per agent** | channel | Agent activity stream (requests, auto-pays, swaps, refusals); each agent posts under its own display name/icon. Owner modal: create agent, rotate key, revoke. |
| Settings / limits | `#ns-settings` | channel | Limit/timelock/swap-param change requests and their releases; alerts when a time-lock is shortened. |
| Activity | `#ns-activity` | channel | Full audit feed (incl. `refused.*` events, shown with a warning tone). |
| Alerts (new) | `#ns-alerts` | channel | Pause, vetoes, failures, low gas, agent refused ≥N times. Pings @here. |

`#ns-` prefix lets the app find its own channels. Channel names are configurable per business (see §5).

## 3. Who sees what (access matrix)

Roles come from `member.roles` (on-chain-backed). Channel membership is *convenience*; enforcement is server-side.

| Channel | Owner | Guardian | Approver/Staff | Agent bot | Viewer |
|---|---|---|---|---|---|
| ns-approvals | ✔ | ✔ | ✔ | – | – |
| ns-treasury, ns-transactions, ns-activity | ✔ | ✔ | ✔ | – | ✔ |
| ns-suppliers | ✔ | ✔ | read | – | read |
| ns-team, ns-settings | ✔ | ✔ | – | – | – |
| ns-agents | ✔ | ✔ | ✔ | posts | – |
| ns-alerts | ✔ | ✔ | – | – | – |

The Bolt app invites each linked member to the channels their role entitles them to, and removes them on revoke.

## 4. Commands and buttons → backend calls

All commands also exist as buttons/modals. Every call is HMAC-signed; the actor is the Slack `{teamId, userId}`.

| Slack action | Backend | Who (decided by the backend from roles) |
|---|---|---|
| `/notslack connect <code>` | `POST /slack/bind` then `/slack/people`, `/slack/link` | the owner (the code is the proof) |
| `/notslack overview`, Home tab | `/v1/overview` | any member |
| `/notslack pay <supplier> <amount> <token>` or modal | `/v1/requestPayment` | requester / staff |
| `/notslack swap` or modal | `/v1/swap` | staff |
| Approve / Reject buttons | `/v1/approve`, `/v1/reject` | approver (never the requester) |
| Veto button (time-locked requests) | `/v1/veto` | vetoer |
| `/notslack pause`, Home ⛔ | `/v1/pause` | guardian |
| `/notslack unpause`, `supplier add|remove`, `timelock <h>`, Release / Cancel buttons | `/v1/ownerAction {op, …}` | **owner only**; the backend signs with the owner's wallet through the portal session signer |
| `/notslack requests|transactions|activity|team|limits` | `/v1/requests|transactions|activity|team|policies` | any member |
| `/notslack sync` | `/slack/people` + `/slack/link` | any |
| @mention / DM in plain English | the same calls, via Claude tools | writes need a **Confirm** click by the asker |

Every response that creates a request also carries `view`: the request in words (`amount: "50 USDC"`, supplier by name), which the cards render.

## 5. Connect flow (implemented)

Precondition: the owner finished the portal wizard (business live).

1. **Code.** Portal → Setup → Slack → *Connect Slack* → `slackConnectCode` → a one-time code `NS-XXXX-XXXX` (1 h, single use).
2. **Bind.** In Slack the owner runs `/notslack connect NS-XXXX-XXXX` → `/slack/bind` sets `business.slack_team_id`. The code is the proof; no OAuth redirect is needed because the app runs in Socket Mode.
3. **Channels.** The app creates (or adopts by name) the nine `#ns-*` channels (approvals, team, settings, alerts private) and keeps `{purpose → channelId}` in its own SQLite.
4. **People.** For each member the portal knows by email: `users.lookupByEmail` → `/slack/link` → `member.slack_user_id` (the owner → `business.owner_slack_user_id`). Unmatched people are listed; they link automatically on `team_join`, on their first command, or on the 10-minute sync.
5. **Access.** Each linked person is invited to the channels their roles allow (§3) and removed from those they lose. Changes are applied when the role hash changes.
6. **Backfill.** The first feed poll posts open requests and the last few transactions/activity items.

Re-running is safe: channels are never duplicated, people are only touched when their roles changed.

## 6. Event feed: backend → Slack (polling, plus Redis nudges)

The app polls `POST /slack/feed {teamId}` every 20 s (`FEED_INTERVAL_MS`) and posts what is new, remembering what it posted in SQLite:

| Feed item | Posted to |
|---|---|
| a request (from Slack, the portal or an agent) | a card in `#ns-approvals`, **edited in place** as its status moves; a line in `#ns-treasury` when a payment/swap completes; `#ns-alerts` if it fails |
| a ledger transaction | `#ns-transactions` (new rows and status changes) |
| an activity item | `#ns-activity`; refusals, pauses and shortened time locks also `#ns-alerts`; an agent's actions also `#ns-agents`, posted under the agent's name; supplier / settings changes also `#ns-suppliers` / `#ns-settings` |
| a team change (added, role change, revoked, agent) | `#ns-team` (and `#ns-agents`), then channel access is re-synced |

If `REDIS_URL` is set, the indexer's status events on `notslack-slack-updates` trigger an immediate refresh of that card instead of waiting for the next poll. Redis is optional.

## 7. What the backend provides (built)

| Piece | Where |
|---|---|
| `POST /slack/bind {code, teamId}`, `/slack/people`, `/slack/link {teamId, slackUserId, email}`, `/slack/feed` (HMAC, no acting user) | `services/orchestrator/src/server.ts`, `portal.ts` |
| `POST /v1/requests|team|activity|transactions|policies` for Slack members | same |
| `POST /v1/ownerAction {op: change|release|cancel|timeLock}` for the Slack user linked as owner; signs through the owner's embedded wallet with the session signer | `portal.slackOwner` |
| `view` (human request) on responses | `server.ts` |
| One-time connect codes, owner Slack identity, link by email | `packages/db` migration `007_slack.sql` |
| Portal: *Connect Slack* code and disconnect | `main/app/components/config/sections-setup.tsx`, `slackConnectCode`, `slackDisconnect` |

Prerequisite for owner actions in Slack: the owner has opened the portal once after this update (it records their wallet id) and approved the session signer, which setup already requires.

Not built: invite **emails** to people who are not in Slack yet (they are linked when they join); multi-workspace OAuth distribution (one workspace per app deployment).

## 8. Data the app stores (its own, small)

`slack_installation` (teamId, botToken encrypted, botUserId) · `slack_channel` (businessId, purpose, channelId) ·
`slack_message` (requestId → channelId, ts). Everything else is read from notSlack. Never store keys, wallet
secrets or API keys of agents in Slack.

## 9. Security checklist

- Verify Slack request signatures on every command/interaction.
- HMAC-sign every call to notSlack; never expose the orchestrator publicly. The Bolt app runs next to it or
  behind a private tunnel.
- Resolve identity from `team_id` + `user.id` in the payload, **never from message text**.
- Ephemeral replies for refusals and private data; public posts only in the role-gated channels.
- Agent API keys (`nsk_…`) are shown once in the portal; Slack never displays or accepts them.
- Idempotency: pass `idempotencyKey = slack message ts` on pay/swap so double clicks and retries don't repeat.
- Time-locked changes always require the portal-defined veto window; Slack cannot shorten it.

## 10. How to verify it end to end

1. Portal: finish setup, open *Setup → Slack*, generate a code.
2. Slack: `/notslack connect <code>` → nine channels, people invited by role.
3. `/notslack overview`; `/notslack pay Acme 5 USDC` → a card in `#ns-approvals`; the approver clicks Approve; the card turns ✅ with a Basescan link and `#ns-transactions` / `#ns-treasury` get lines.
4. As a member without the role, click Approve → a private "needs the … role" refusal; it also shows in `#ns-activity` as refused.
5. Owner: `/notslack supplier add Acme 0x…` → time-locked card; after the window, Release from the card.
6. Guardian: `/notslack pause` → `#ns-alerts` pings `@here`; the next payment is refused (`IsPaused`).
7. An agent request from the API appears as a card in `#ns-approvals` and its actions in `#ns-agents`.
8. @mention: "pay Acme 5 USDC" → a Confirm button only the asker can click; it expires in 10 minutes.
