# @notslack/orchestrator

Turns a request from Slack, an agent (MCP/API) or the owner portal into exactly one vault call (spec §5.2, §10).

```
actor → business + principal (active, role) → token/amount/supplier → vault function → pre-flight as 0xGov → request row + audit → Relayer intent
```

| Who | Asks for | Vault function | Path |
|---|---|---|---|
| Staff (REQUESTER) | payment ≤ fastCap | `pay` | FAST_APPROVER one click (`approve` / `reject`) |
| Staff | payment > fastCap | `payLarge` | veto window = the account time lock (`veto` by any VETOER, Risk Agent included), then owner `releaseTx` |
| Agent (AI_AGENT) | payment | `agentPay` | FAST_APPROVER one click |
| Agent | auto-pay an invoice | `agentAutoPay` | one signature, no human |
| Staff / agent | swap | `swap` / `agentSwap` | one click / one signature |
| Guardian (Meera, Risk Agent) | pause | `pause` | one signature |
| Owner (passkey) | setters, unpause | `set*`, `unpause` | `ownerRequest` → unsigned tx → `trackOwnerTx`, time lock (vetoable), `releaseTx` |
| Owner (passkey) | change the time lock | Bloxchain `TIMELOCK_UPDATE` | `timeLockChange` → digest to sign → `timeLockSubmit` → Relayer; instant |

Swaps use the **TreasuryGuardHook pool** for the pair when the vault allows it (`allowedPool` for staff, `agentPool` for agents). If not, they use the plain pool, which is the case for vaults from the V1 factory. The hook's refusals come back as named reasons: `PriceDeviation`, `SwapTooLarge`, `AgentCooldown`.
- **At approval** a staff swap is simulated again. If the pool drifted since the request, the approver gets `PriceDeviation` or `BelowOracleFloor` and the request stays PENDING; approve again after a rebalance.
- **`overview.swapGuard`** (for `get_policy`, the portal and Slack): the hook's limits, each guarded pool's live deviation from Chainlink with `tradable`, staff/agent allowed, and `agentReadyIn` seconds.
- **After the swap** the Indexer stores the hook's `GuardedSwap` result on the request (`details.amountOut`, `details.tickAfter`).

**Time lock.** Each business picks its own at onboarding (`onboardBusiness({ timeLockSec })`, 1 to 90 days, default 24h). It is a single delay for the whole account: every delayed path (payLarge, setters, unpause, ownership transfer) uses it.
- The orchestrator reads it from chain on every request. A payLarge deadline is lock + 48h, so the owner always has two days to release.
- Changing the lock takes one owner signature and applies instantly, to new requests only. Shortening it is logged as `timelock.shorten.signed` for the Slack alert.

**Portal (Privy).** `POST /portal/<action>` (HMAC, body `{ user, ...input }`) is on when `PRIVY_APP_ID`/`PRIVY_APP_SECRET` and `RELAYER_KEY` are set (`src/portal.ts`).
- `user` is what the portal's server verified from the Privy access token: `userId`, `email`, the embedded `wallet`, and the token itself (`jwt`) only for owner actions.
- The owner is matched by Privy user id (`business.owner_privy_user_id`); members by Privy id or invited email. Staff actions from the portal go through `/v1/<action>` with actor `{ kind: "privy", businessId, userId, email }`.
- Owner actions are signed by the owner's embedded wallet: Privy exchanges the JWT for the user's signing key (`authorizationContext.user_jwts`). No key reaches us.
- `onboard` maps the wizard config to `BusinessSetup` + `Org`, creates Privy server wallets for the team and agents, and runs `onboardBusiness()` in the background; `onboardStatus` returns progress, the read-back, and fresh agent API keys once.

**Pre-flight.** Every call is simulated (`eth_call` from 0xGov) before anything is signed. A vault revert becomes `422 { error: "<VaultError>", reason: "<plain words>" }`.

**HTTP.** `POST /v1/<action>`:
- Slack app and portal: HMAC header `x-notslack-auth`, body `{ actor, ...input }`.
- Agents: `authorization: Bearer <apiKey>`. They can only call the spec §13.3 tools: `requestPayment`, `autoPay`, `swap`, `overview`, plus `veto` and `pause` (which need the VETOER and GUARDIAN roles, so in practice only the Risk Agent). Agents name suppliers and never pass an address. Auto-pay only goes to auto-pay-eligible suppliers.

**Env.** `ORCHESTRATOR_PORT`, `ORCHESTRATOR_SHARED_SECRET`, `RPC_URL`, `DATABASE_URL`, `REDIS_URL`; for the portal `PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `RELAYER_KEY` (submits onboarding batches), `FUNDER_PK` (testnet gas + faucet).

**Tests.**
- `npm test`: routing rules and HTTP auth.
- `npx tsx test/live/preflight.ts`: vault reasons, live.
- Full gate: `npm run gate:p6 -w @notslack/e2e`.
