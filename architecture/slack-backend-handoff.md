# Slack app ⇄ notSlack backend: developer handoff

> **Status: built and wired.** `services/slack/` implements this contract and the backend serves it. Use this document as the reference for the wire format and for running both sides. `services/slack/README.md` is the quick run guide.

Read [slack-integration.md](./slack-integration.md) first for *what* to build (channels, mapping, flows).
This document is *how to talk to the backend*: exact wire format, endpoints, events, and how we test your work.

**Your deliverable:** a self-contained Slack Bolt app in `services/slack/` (see §9), pushed to GitHub. You never
need our keys, our database or Privy. You only need the four values in §1.

---

## 0. Run it (both sides)

### Backend (the owner of the notSlack repo)

```bash
# one terminal per command; never run two dev:stack at once (they fight for ports 7400/7401)
REDIS_URL='rediss://default:<password>@<host>.upstash.io:6379' npm run dev:stack -w @notslack/e2e   # signer, relayer, indexer, orchestrator + migrations (007 is new)
cloudflared tunnel --url http://127.0.0.1:7400                                                       # prints https://<random>.trycloudflare.com
```

Give the Slack side `ORCHESTRATOR_URL` (the tunnel), `ORCHESTRATOR_SHARED_SECRET` (in `main/.env.local`), `REDIS_URL` (optional). The owner then opens the portal once (it records the owner's wallet id for Slack owner actions).

### Slack app

```bash
git pull origin master && npm install        # repo root, Node >= 22.5
cd services/slack && cp .env.example .env    # fill in the keys below
npm start
```

**Keys in `services/slack/.env`**

| Key | Required | Where it comes from |
|---|---|---|
| `ORCHESTRATOR_URL` | yes | backend owner: the tunnel URL (changes if the tunnel restarts) |
| `ORCHESTRATOR_SHARED_SECRET` | yes | backend owner (64 hex chars, `main/.env.local`) |
| `SLACK_BOT_TOKEN` | yes | api.slack.com/apps → OAuth & Permissions → Bot User OAuth Token (`xoxb-…`) |
| `SLACK_APP_TOKEN` | yes | Basic Information → App-Level Tokens, scope `connections:write` (`xapp-…`) |
| `SLACK_SIGNING_SECRET` | yes | Basic Information → App Credentials |
| `REDIS_URL` | no | same Redis as the backend; without it cards refresh on the 20 s poll |
| `ANTHROPIC_API_KEY` | no | enables the @mention / DM agent |
| `ANTHROPIC_MODEL`, `FEED_INTERVAL_MS`, `DB_PATH`, `PORT`, `NS_CARD_IMAGES` | no | tuning; see `.env.example` |

`SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` are **not** needed: one workspace connects with a code over Socket Mode.
Create the Slack app from `services/slack/slack-manifest.yaml` (scopes, events, slash command, Socket Mode).

### Connect and check

1. Portal → Setup → Slack → *Connect Slack* → code `NS-XXXX-XXXX`.
2. Slack, as the owner: `/notslack connect NS-XXXX-XXXX` → channels created, people linked by email and invited by role.
3. Smoke test: `/notslack overview`. From a shell, a signed `POST /v1/overview` for an unlinked workspace answers `422 NoBusiness`: that means the signature is accepted.

---

## 1. What the Slack side needs from the backend owner

Only `ORCHESTRATOR_URL`, `ORCHESTRATOR_SHARED_SECRET` and optionally `REDIS_URL` (§0). The Slack side never needs our database,
Privy, or any wallet key. Health check: `GET $ORCHESTRATOR_URL/health` → `{"ok":true}`.

## 2. Authenticating every call

All calls are `POST`, JSON body, with header `x-notslack-auth: <unixSeconds>.<hmacHex>`.
`hmacHex = HMAC_SHA256(secret, "<unixSeconds>." + rawBodyString)`. Clock skew allowed: 60 s. Sign the **exact
string you send**.

```ts
import { createHmac } from "node:crypto";

// bigints (none in your payloads today) would be {"$bigint":"123"}; plain JSON.stringify is fine otherwise.
export async function ns<T>(action: string, actor: Actor, input: object = {}): Promise<T> {
  const body = JSON.stringify({ actor, ...input });
  const ts = Math.floor(Date.now() / 1000);
  const mac = createHmac("sha256", process.env.ORCHESTRATOR_SHARED_SECRET!).update(`${ts}.${body}`).digest("hex");
  const res = await fetch(`${process.env.ORCHESTRATOR_URL}/v1/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-notslack-auth": `${ts}.${mac}` },
    body,
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.reason ?? json.error), { status: res.status, code: json.error });
  return json as T;
}
type Actor = { kind: "slack"; teamId: string; userId: string };
```

The actor is always `{ kind: "slack", teamId, userId }` taken from the Slack payload (`body.team.id`,
`body.user.id`). **Never** take identity from message text. The backend finds the business by `teamId`, the
member by `userId`, and enforces their roles.

## 3. Endpoints: `POST /v1/<action>`

These are the actions Slack uses. `reason?` is always optional free text (≤ 500 chars). `amount` is a decimal string
(`"500"`, `"1,250.50"`). `token` ∈ `USDC | OpenUSD | ETH`. Suppliers are named, **never** by address.

| Action | Body (besides `actor`) | Who (on-chain role decides) |
|---|---|---|
| `requestPayment` | `{ to: "<supplier name>", token, amount, ref?, reason?, idempotencyKey? }` | staff / requester |
| `autoPay` | `{ to, token, amount, invoice, idempotencyKey? }` | auto-pay role |
| `swap` | `{ tokenIn, tokenOut, amountIn, reason?, idempotencyKey? }` | staff |
| `approve` | `{ requestId }` | approver (not the requester: `SelfApproval`) |
| `reject` | `{ requestId, reason? }` | approver |
| `veto` | `{ requestId, reason? }` | vetoer, on time-locked requests |
| `pause` | `{ reason? }` | guardian |
| `ownerAction` | `{ op: "change", change: {op:"setRecipient", address, ok, name?} \| {op:"setTokenPolicy", token, policy} \| {op:"setSwapParams", …} \| {op:"unpause"} }`, or `{ op: "release" \| "cancel", requestId }`, or `{ op: "timeLock", seconds }` | **the Slack user linked as the owner**. The backend signs with the owner's wallet (session signer); Slack never signs |
| `overview` | `{}` | any member |
| `requests`, `team`, `activity`, `transactions`, `policies` | `{}` | any member (Slack only; agents get 403) |

`ownerRequest`, `releaseTx` and `ownerCancelTx` are **not** for Slack: they only return an unsigned transaction. Use `ownerAction`.

Always pass `idempotencyKey` on `requestPayment`, `autoPay`, `swap`: use the Slack interaction's `trigger_id` or message
`ts`, so double clicks and retries return `next: "already requested"` instead of paying twice.

### Responses (HTTP 200)

Actions that create or change a request return:

```jsonc
{
  "request": { /* the raw database row: base-unit amounts, supplier address. Do NOT render this */ },
  "view": { "id": "uuid", "fn": "pay|payLarge|agentPay|swap|…", "status": "NEW|REQUESTED|PENDING|APPROVING|COMPLETED|FAILED|CANCELLED|EXPIRED|ERROR",
            "amount": "50 USDC", "tokenOut": "USDC", "supplier": "Acme", "reason": "…", "releaseAt": "ISO|undefined", "txId": "…", "error": "…" },
  "fn": "pay",
  "next": "plain-language next step; show it in the card"
}
```

`overview` returns the dashboard snapshot (use for the Home tab and `/notslack balance`):

```jsonc
{
  "business": "slug", "vault": "0x…", "gov": "0x…", "role": "owner|member", "roles": ["…"],
  "prices": { "USDC": 1, "OpenUSD": 1, "ETH": 3000 },
  "paused": false, "autoPayEnabled": true,
  "timeLock": { "seconds": 86400, "text": "24h" },
  "tokens": [{ "token": "USDC", "balance": "100", "enabled": true,
               "caps": { "pay": "500", "agentPay": "200", "autoPay": "100", "swap": "1000", "agentSwap": "200" },
               "leftToday": { "payments": "…", "agentPay": "…", "autoPay": "…", "swaps": "…", "agentSwaps": "…" },
               "dailyLimit": { "…": "…" } }],
  "suppliers": [{ "name": "Acme", "address": "0x…", "autoPay": true, "monthLeft": {}, "monthCap": {} }],
  "swapGuard": { /* guarded pools + agent readiness */ },
  "pending": [ { "id": "uuid", "fn": "pay", "status": "PENDING", "amount": "50 USDC", "supplier": "Acme", "ref": "…", "reason": "…", "txId": "…", "releaseAt": "ISO|undefined", "error": "…" } ]
}
```

### Errors

| HTTP | Body | Meaning / what to show |
|---|---|---|
| 400 | `{error:"bad request", issues:[…]}` | your payload is malformed (a bug on your side) |
| 401 | `{error:"unauthorized"}` | bad/old signature, wrong secret, clock skew > 60 s |
| 403 | `{error:"forbidden"}` | not an allowed action for this caller |
| 404 | `{error:"not found"}` | wrong action name |
| **422** | `{error:"<Code>", reason:"<plain text>"}` | **a refusal. Normal, expected. Show `reason` in an ephemeral message to the clicker.** |
| 500 | `{error:"internal"}` | backend fault; show "something went wrong, try again" and log |

Common 422 `error` codes: `MissingRole`, `UnknownMember` (user not linked yet), `NoBusiness` (workspace not bound),
`UnknownSupplier`, `NotSupplier`, `DailyLimit`, `AboveFastCap`, `AboveAgentCap`, `IsPaused`, `SelfApproval`,
`NotPending` (already decided; refresh the card), `BeforeReleaseTime`, `Expired`, `BadAmount`, `SameToken`,
`PoolNotAllowed`, `TokenDisabled`. Never hard-code the text; render `reason`. Refusals are also written to the
business's audit/Activity feed by the backend, so you don't log them yourself.

## 4. Status events (backend → you): BullMQ queue `notslack-slack-updates`

Connect with `new Worker("notslack-slack-updates", handler, { connection: { url: REDIS_URL } })`.
Job `name` = the status; `jobId` = `<requestId>.<status>`; deliveries are at-least-once, so dedupe on `jobId`.

```jsonc
{
  "requestId": "uuid",          // the same id the /v1 calls return as request.id
  "businessId": "uuid",
  "fn": "pay|payLarge|agentPay|agentAutoPay|swap|agentSwap|setRecipient|setTokenPolicy|…|pause|unpause",
  "status": "COMPLETED|FAILED|CANCELLED",
  "txId": "123",                // string
  "txHash": "0x…",              // link: https://sepolia.basescan.org/tx/<txHash>
  "error": "…",                 // FAILED only (decoded revert text)
  "swap": { "amountIn": "…", "amountOut": "…", "tickAfter": 0 }   // swaps through the guarded pool only; bigints arrive as strings
}
```

Handling: look up your stored `requestId → {channel, ts}`, **edit that card in place** (green ✅ Paid / ❌ Failed
with `error` / ⛔ Cancelled), add a Basescan link, and post a one-liner to `#ns-treasury` on `COMPLETED` payments/swaps.
Do not post a new message per event.

Events for *pending / time-lock-ready* states are not on this queue yet (§7). For now, show pending state from the
`/v1` response (`request.status`, `release_at`) and from `overview.pending`.

## 5. Card flow, end to end (reference)

1. `/notslack pay Acme 50 USDC` → `ns("requestPayment", actor, {...})`.
2. Response `next` says whether it executes immediately (small, staff) or needs approval / the time lock.
3. Post a card in `#ns-approvals` with `request.id` in the button `value`. Save `request.id → {channel, ts}`.
4. Approver clicks Approve → `ns("approve", actorOfClicker, { requestId })`. A 422 `SelfApproval`/`MissingRole` →
   ephemeral reply with `reason`.
5. Queue event `COMPLETED` → edit the card, add the tx link.

## 6. Identity linking (built)

`/notslack connect <code>` binds the workspace (`business.slack_team_id`) and links people by **Slack email = the email the person was added with in the portal**
(`users.lookupByEmail` → `POST /slack/link {teamId, slackUserId, email}`). The owner links through `business.owner_email`. If someone who
isn't linked yet runs a command, the app links them from their Slack profile email and retries once. An unknown email gets `NotAMember`
("ask the owner to add the email you use in Slack").

### The setup calls (HMAC, no acting user): `POST /slack/<action>`

| Action | Body | Returns |
|---|---|---|
| `bind` | `{ code, teamId, teamName? }` | `{ businessId, slug, name, gov, vault }`; 422 `BadCode` if unknown, used or expired |
| `people` | `{ teamId }` | `{ …business, people: [{ kind: owner\|member\|agent, id, name, email, roles, slackUserId, status }] }` |
| `link` | `{ teamId, slackUserId, email }` | `{ linked: { kind, id, roles } \| null }` |
| `feed` | `{ teamId }` | `{ requests, transactions, activity, team }`, the same shapes as the portal's tables, for the feed channels |

## 7. Not built (build around it)

| Not built | Effect |
|---|---|
| Invite **emails** to people who aren't in Slack yet | they are linked when they join Slack with that email (`team_join`), or on their first command |
| Public "Add to Slack" OAuth for many workspaces | one workspace per deployment, connected by code. Multi-workspace needs a public redirect URL and per-team tokens (the store already keys by `teamId`) |
| Agents acting through Slack | by design they don't: they use their API key against `/v1/*`. Slack shows them (`#ns-agents`) and the owner manages them in the portal |
| Revoking a member's on-chain role | revoking removes them from Slack channels and the portal; the on-chain role removal is a separate backend item |

## 8. Rules that keep it safe

- Verify Slack request signatures (Bolt does this) and run in Socket Mode if you have no public URL.
- Never log or post the HMAC secret, `REDIS_URL`, bot tokens, or agent API keys.
- Use ephemeral messages for refusals and personal data; public posts only in role-appropriate channels.
- Don't compute limits or permissions yourself. Show buttons to everyone entitled to *see* the card; the backend decides who may *act*.
- No keys, no chain RPC, no Privy: if you think you need one, ask us for an endpoint instead.

## 9. Repo layout

```
services/slack/
  src/main.ts            commands, modals, card buttons, Home tab, NL agent, team_join, BullMQ nudge
  src/notslack.ts        the only code that talks to the backend (ns() and nsSlack())
  src/slack/provision.ts connect, channels, link by email, invite/kick by role
  src/roles.ts           role → channel matrix
  src/feed.ts            polls /slack/feed and posts to the channels
  src/cards/*            pure Block Kit builders
  src/agent/*            Claude tools; reads run, writes wait for a Confirm click
  src/store.ts           this app's own SQLite (node:sqlite, no native build)
  slack-manifest.yaml  .env.example  README.md  test/
```

## 10. How we verify it (acceptance)

Run the backend and the Slack app as in §0, then in a linked test workspace:

1. `/notslack overview` shows real balances, caps and suppliers.
2. A small payment executes; the card turns ✅ with a Basescan link; `#ns-transactions` and `#ns-treasury` get lines.
3. A larger payment waits: the requester clicking Approve gets a private `SelfApproval` refusal; another approver completes it.
4. A time-locked supplier change: Veto by a vetoer, Release by the owner after the window (both from the card).
5. `/notslack pause` by a guardian pings `#ns-alerts`; the next payment is refused `IsPaused`.
6. A user without the role clicks Approve → private `MissingRole`; nothing on-chain changes; the refusal appears in `#ns-activity`.
7. Double-clicking Approve, or Confirm on an agent proposal, never double-pays.
8. Restart the Slack app mid-flight: cards still update when the status changes.
9. Everything also appears in the portal's Requests, Transactions and Activity pages.
10. An agent request made with its API key shows up as a card in `#ns-approvals` and in `#ns-agents`.
