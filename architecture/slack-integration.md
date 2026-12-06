# notSlack ⇄ Slack: integration architecture

For whoever builds the Slack Bolt app. The portal stays the setup surface; Slack becomes the day-to-day surface.
Everything the portal can show or do has a home in the workspace. This doc says where, and which backend call
backs it.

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
