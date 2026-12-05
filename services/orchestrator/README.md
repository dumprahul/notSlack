# @notslack/orchestrator

Turns a request from Slack, an agent (MCP/API) or the owner portal into exactly one vault call (spec §5.2, §10).

```
actor → business + principal (active, role) → token/amount/supplier → vault function → pre-flight as 0xGov → request row + audit → Relayer intent
```

| Who | Asks for | Vault function | Path |
|---|---|---|---|
| Staff (REQUESTER) | payment ≤ fastCap | `pay` | FAST_APPROVER one click (`approve` / `reject`) |
| Staff | payment > fastCap | `payLarge` | 24h veto window (`veto`), then owner `releaseTx` |
| Agent (AI_AGENT) | payment | `agentPay` | FAST_APPROVER one click |
| Agent | auto-pay an invoice | `agentAutoPay` | one signature, no human |
| Staff / agent | swap | `swap` / `agentSwap` | one click / one signature |
| Guardian | pause | `pause` | one signature |
| Owner (passkey) | setters, unpause | `set*`, `unpause` | `ownerRequest` → unsigned tx → `trackOwnerTx`, 24h, `releaseTx` |

**Pre-flight.** Every call is simulated (`eth_call` from 0xGov) before anything is signed. A vault revert becomes `422 { error: "<VaultError>", reason: "<plain words>" }`.

**HTTP.** `POST /v1/<action>`:
- Slack app and portal: HMAC header `x-notslack-auth`, body `{ actor, ...input }`.
- Agents: `authorization: Bearer <apiKey>`. They can only call `requestPayment`, `autoPay`, `swap` and `overview`.

**Env.** `ORCHESTRATOR_PORT`, `ORCHESTRATOR_SHARED_SECRET`, `RPC_URL`, `DATABASE_URL`, `REDIS_URL`.

**Tests.**
- `npm test`: routing rules and HTTP auth.
- `npx tsx test/live/preflight.ts`: vault reasons, live.
- Full gate: `npm run gate:p6 -w @notslack/e2e`.
