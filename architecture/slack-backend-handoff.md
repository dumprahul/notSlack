# Slack app ⇄ notSlack backend: developer handoff

Read [slack-integration.md](./slack-integration.md) first for *what* to build (channels, mapping, flows).
This document is *how to talk to the backend*: exact wire format, endpoints, events, and how we test your work.

**Your deliverable:** a self-contained Slack Bolt app in `services/slack/` (see §9), pushed to GitHub. You never
need our keys, our database or Privy. You only need the four values in §1.

---

## 0. Quick start (15 minutes)

**The backend is run by the dev host (the person who owns the notSlack repo).** It is already running when you
start: orchestrator + signer + relayer + indexer, Supabase Postgres, Upstash Redis, a Cloudflare tunnel in front
of the orchestrator, all on Base Sepolia. You do not install or run any of that. Architecture and vocabulary:
[slack-integration.md §0](./slack-integration.md).

1. **Pull:** `git pull origin master`, then `npm install` at the repo root. Your code goes in `services/slack/` (§9).
2. **Receive three values from the dev host** (never in git, never in chat; use a password manager):

   ```bash
   # services/slack/.env
   ORCHESTRATOR_URL=https://<random>.trycloudflare.com   # changes if the dev host restarts the tunnel
   ORCHESTRATOR_SHARED_SECRET=<64 hex chars>
   REDIS_URL=rediss://default:<password>@<host>.upstash.io:6379   # note rediss:// (TLS)
   ```

3. **Add your own Slack values** to the same file (from your Slack app settings): `SLACK_BOT_TOKEN`,
   `SLACK_APP_TOKEN` (Socket Mode), `SLACK_SIGNING_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`. Commit only
   `.env.example` with the names.
4. **Smoke test the connection** (`services/slack/scripts/ping.ts`, run `npx tsx scripts/ping.ts`):

   ```ts
   import { createHmac } from "node:crypto";
   const url = process.env.ORCHESTRATOR_URL!, secret = process.env.ORCHESTRATOR_SHARED_SECRET!;
   console.log("health:", await (await fetch(`${url}/health`)).json());          // expect { ok: true }
   const body = JSON.stringify({ actor: { kind: "slack", teamId: "T_UNLINKED", userId: "U_UNLINKED" } });
   const ts = Math.floor(Date.now() / 1000);
   const mac = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
   const r = await fetch(`${url}/v1/overview`, { method: "POST", headers: { "content-type": "application/json", "x-notslack-auth": `${ts}.${mac}` }, body });
   console.log(r.status, await r.json());
   // 422 { error: "NoBusiness", ... }  → signature OK, workspace just isn't linked yet. THIS IS SUCCESS.
   // 401 unauthorized                  → wrong secret or clock off by more than 60 s
   ```

   Redis check: `new Queue("notslack-slack-updates", { connection: { url: REDIS_URL } }).getJobCounts()` should
   return without error.
5. **Send the dev host** your workspace id (`T…`) and each tester's Slack user id (`U…`) + email. They link
   them to a test business (§6). After that `overview` returns real balances.
6. **Build in the order of §10 of [slack-integration.md](./slack-integration.md)**; start with approval cards.

**"Add to Slack" OAuth** (already scaffolded in `tests/dashboard/app/api/slack/callback/route.ts`): after the code
exchange, store `team.id` + the bot token in **your own** store (§9 `store.ts`) and tell the dev host the `team.id`
so the workspace gets bound. Slack tokens never go to the notSlack backend.

---

## 1. What we give you (and nothing else)

| Value | What it is | How you get it |
|---|---|---|
| `ORCHESTRATOR_URL` | HTTPS URL of the backend API | from us (tunnel or deployed URL) |
| `ORCHESTRATOR_SHARED_SECRET` | HMAC key (64 hex chars) | from us, via a password manager. Never commit. |
| `REDIS_URL` | where status events arrive (BullMQ) | from us |
| `TEST_TEAM_ID` | Slack workspace id linked to a test business | you tell us your workspace's `T…` id; we link it |

Plus a **test business** with members already linked to your Slack user ids (§6).
Health check: `GET $ORCHESTRATOR_URL/health` → `{"ok":true}`.

Your own env (never in git): `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` (Socket Mode), `SLACK_SIGNING_SECRET`, plus the four above.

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

Only these exist for Slack today. `reason?` is always optional free text (≤ 500 chars). `amount` is a decimal string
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
| `ownerRequest` | `{ fn, args: [...], reason? }`, `fn` ∈ `setTokenPolicy, setRecipient, setAutoPay, setPool, setSwapParams, unpause` | owner |
| `releaseTx` | `{ requestId }` | owner, after the veto window |
| `ownerCancelTx` | `{ requestId }` | owner |
| `overview` | `{}` | any member |

Always pass `idempotencyKey` on `requestPayment`, `autoPay`, `swap`: use the Slack interaction's `trigger_id` or message
`ts`, so double clicks and retries return `next: "already requested"` instead of paying twice.

### Responses (HTTP 200)

Actions that create or change a request return:

```jsonc
{
  "request": { "id": "uuid", "fn": "pay|payLarge|agentPay|swap|…", "status": "PENDING|APPROVED|…", "amount": "…", "token": "USDC", "supplier": "0x…", "reason": "…", "release_at": null },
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

## 6. Identity linking (until we ship the email linker)

The backend resolves `teamId → business.slack_team_id` and `userId → member.slack_user_id`. Today those columns
are filled by us from the portal members (matched by email). **Tell us**: your workspace `T…` id and each tester's
`U…` id + email, and we link them in the test business. If a user isn't linked you'll get 422 `UnknownMember`,
so show "ask your admin to link your Slack account".

## 7. What does not exist yet (do **not** wait; build around it)

| Missing | Interim |
|---|---|
| Read endpoints for Slack (`requests`, `team`, `activity`, `transactions`, `policies`) | Use `overview` (balances, limits, suppliers, pending). Feed channels (`#ns-transactions`, `#ns-activity`) stay empty until we add them. Write your renderers against the shapes in the portal so they drop in. |
| Events for ledger/audit/team/agent changes, pending and time-lock-ready | Only the request-status queue in §4 exists. |
| `slack.bind` / channel map / `linkMember` endpoints | Keep `{purpose → channelId}` in your own store; we link workspace + members by hand (§6). |
| Agents acting through Slack | By design they don't. Agents use their API key against `/v1/*` with `Authorization: Bearer nsk_…`, not you. |

We'll announce each piece as it lands; contracts above won't change, only grow.

## 8. Rules that keep it safe

- Verify Slack request signatures (Bolt does this) and run in Socket Mode if you have no public URL.
- Never log or post the HMAC secret, `REDIS_URL`, bot tokens, or agent API keys.
- Use ephemeral messages for refusals and personal data; public posts only in role-appropriate channels.
- Don't compute limits or permissions yourself. Show buttons to everyone entitled to *see* the card; the backend decides who may *act*.
- No keys, no chain RPC, no Privy: if you think you need one, ask us for an endpoint instead.

## 9. Repo layout and how you hand it back

```
services/slack/
  package.json          # name "@notslack/slack", scripts: "start": "tsx src/main.ts", "test": "tsx --test test/*.test.ts"
  src/main.ts           # Bolt app (Socket Mode), registers commands/actions/home tab, starts the BullMQ worker
  src/notslack.ts       # the ns() client from §2 (the only place that talks to the backend)
  src/cards/*.ts        # Block Kit builders (pure functions: data in → blocks out)
  src/store.ts          # requestId→message map, purpose→channelId map, installation (SQLite file or a Postgres table you own)
  .env.example          # names only, no values
  README.md             # how to run + which Slack scopes/manifest
  slack-manifest.yaml   # the app manifest, so anyone can create the app in one click
```

Rules: branch `slack-app`, push to GitHub, never commit `.env`. Keep card builders pure so they're testable without Slack.
`npm install` from the repo root must still work (the root `package.json` already globs `services/*`).

## 10. How we verify your push (so you know what "done" means)

We run, in this order:

```bash
git pull && git checkout slack-app
npm install
npm run dev:stack -w @notslack/e2e        # our backend: signer, relayer, indexer, orchestrator
cd services/slack && cp .env.example .env # fill in tokens + the 4 values in §1
npm start
```

Then in a linked test workspace we check:

1. `/notslack overview` (or the Home tab) shows real balances, caps and suppliers.
2. A staff `pay` ≤ fast cap executes and the card turns ✅ with a working Basescan link.
3. A larger payment creates an approval card; the requester clicking Approve gets a `SelfApproval` refusal;
   another approver's click completes it.
4. Veto on a time-locked change, `pause` by a guardian, and `IsPaused` refusing the next payment.
5. A user with no role clicks Approve → ephemeral `MissingRole` reason, nothing changes on-chain.
6. A double click on Approve does not double-pay (idempotency).
7. Restarting the Bolt app mid-flight still updates existing cards when the event arrives.
8. All of it appears in the portal's Requests, Transactions and Activity pages.

If all eight pass, the Slack side is accepted.
