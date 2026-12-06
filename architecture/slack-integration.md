# notSlack ⇄ Slack: integration architecture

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

## 4. Slash commands / shortcuts → backend calls

All commands also exist as buttons/modals. `i` = input; actor is always `{kind:"slack", teamId, userId}`.

| Slack action | Backend | Notes |
|---|---|---|
| `/notslack pay <supplier> <amount> <token> [reason]` | `POST /v1/requestPayment {to,token,amount,reason}` | Supplier **by name**. Staff small → direct; large/agent → approval card. |
| `/notslack swap <in> <out> <amount>` | `POST /v1/swap` | |
| Approve / Reject button | `/v1/approve`, `/v1/reject {requestId}` | Card actions carry the request UUID. |
| Veto button | `/v1/veto {requestId, reason}` | Needs VETOER role. |
| `/notslack pause` | `/v1/pause {reason}` | GUARDIAN. Big red button on Home too. |
| `/notslack overview` / Home tab | `/v1/overview` | Balances, limits, pending. |
| Owner: supplier/limit/swap/unpause change | `/v1/ownerRequest {fn,args,reason}` | Creates a time-locked request; card appears in ns-approvals. |
| Owner: Release / Cancel | `/v1/releaseTx`, `/v1/ownerCancelTx {requestId}` | After the veto window. |
| Owner: change time-lock | `/v1/timeLockChange {seconds,reason}` then `/v1/timeLockSubmit` | Shortening posts to ns-alerts. |

Owner-only actions that need the owner's Privy wallet signature (create business, team changes) stay **in the
portal**; Slack deep-links to them (`https://<portal>/configure`). Owner-sent requests above go through the
Orchestrator's owner path, which is what the `owner`/`privy` actors already do.

## 5. Connect flow (after the portal onboarding)

Precondition: the owner finished the wizard. Business, vault, members (by email) and agents already exist.

1. **Install.** Portal Setup page → "Add to Slack" → Slack OAuth (`bot` scopes: `channels:manage`, `groups:write`,
   `chat:write`, `chat:write.customize`, `users:read`, `users:read.email`, `im:write`, `commands`).
2. **Bind workspace → business.** The OAuth `state` carries a short-lived signed `businessId` (portal issues it).
   On callback the Bolt app calls **`slack.bind {businessId, teamId, botToken(ref)}`** → sets
   `business.slack_team_id`. (Backend call to add, see §7.)
3. **Provision channels.** App creates the `#ns-*` channels from §2 (or adopts existing ones the owner picks in a
   modal), stores `{purpose → channelId}`, and sets `business.approvals_channel`.
4. **Link people by email.** For every portal member: `users.lookupByEmail(member.email)` → `slack.linkMember
   {businessId, memberId, slackUserId}` → sets `member.slack_user_id`. Unmatched members get a DM/email invite;
   they link automatically when they join (`team_join` event, same lookup).
5. **Invite to channels by role** (§3), post a welcome card in `#ns-team`, publish the Home tab.
6. **Agents.** Per agent: create a bot persona (display name + icon via `chat:write.customize`; a real Slack bot
   user per agent is optional). Agents do **not** act through Slack; they act via API key. Slack only *shows*
   them (feed, status, limits) and lets the owner rotate/revoke.
7. **Backfill.** Post the last N `activity`/`transactions` rows into their channels so the workspace isn't empty.

Idempotent: re-running connect never duplicates channels (look up by stored channel id, then by name).

## 6. Event feed: backend → Slack

Today the indexer publishes request status changes to BullMQ queue **`notslack-slack-updates`**
(`{requestId, status, txId, …}`, jobId `<requestId>.<status>`). The Bolt app is the consumer:

| Event | Source | Slack effect |
|---|---|---|
| request created / approved / executing / paid / failed / cancelled / vetoed | existing queue | edit the card in `#ns-approvals`; post summary to `#ns-treasury` on paid |
| time-lock pending / ready / released | existing queue (`*.signed`) | countdown + Release button; ping owner when ready |
| any `chain_tx` row (new or status change) | **to add**: `ledger:*` events | line in `#ns-transactions` |
| audit event (`describeAudit` text + tone) | **to add** | `#ns-activity`; `refused.*` and `pause` also to `#ns-alerts` |
| member joined / role changed / revoked | **to add** | `#ns-team`, channel invites/kicks |
| agent key rotated / agent revoked | **to add** | `#ns-agents` |

Delivery rules: at-least-once, so dedupe on jobId; edit-in-place by storing `requestId → {channel, ts}`.

## 7. Backend work that has to exist (our side)

These are the gaps between today's code and this design. I'll build them; she only consumes them.

| # | Addition | Why |
|---|---|---|
| B1 | **Read API for Slack actors**: `requests`, `team`, `activity`, `transactions`, `policies` exposed to `{kind:"slack"}` actors (today only `privy` can call the portal reads). Same role gating. | Home tab, digests, `/notslack list` |
| B2 | `slack.bind {businessId, teamId}` + `slack.channels {businessId, map}` | store the workspace and channel map (replace the single `approvals_channel` column with a `slack_channel(business_id, purpose, channel_id)` table) |
| B3 | `slack.linkMember {memberId, slackUserId}` and **email-based resolution** | `principalBySlack` only matches `slack_user_id` today; portal members exist by email. Linking must fill the id; the orchestrator already uses it. |
| B4 | Event fan-out for ledger, audit, team and agent events onto the queue, with a stable envelope `{type, businessId, at, payload}` | feed channels (§6) |
| B5 | Signed install-state token endpoint in the portal | OAuth `state` for step 2 |
| B6 | Invite emails (portal side) | members who aren't in Slack yet |

Until B1–B3 land, the Bolt app can already do: pay, swap, approve/reject/veto, pause, overview, owner requests,
and consume the existing request-status queue. Everything else is feed/read functionality that waits on B1/B4.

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

## 10. Build order for her

1. OAuth install + bind (needs B2/B5) → channels created.
2. Member linking by email (B3) + role-based invites.
3. `#ns-approvals` cards with Approve/Reject/Veto driven by the **existing** queue and `/v1/*` actions: the core
   value; works before the other backend pieces.
4. Slash commands `pay`, `swap`, `pause`, `overview`.
5. Owner flows: supplier/limit requests, Release/Cancel.
6. Feed channels (transactions, activity, alerts, team, agents) once B1/B4 are in.
7. App Home tab.
