# notSlack — Build Plan & Tracker

> Source of truth for **what we build, in what order, and how we know it's done.**
> Specs: [`notSlack Spec v2.docx`](./notSlack%20Spec%20v2.docx) · Protocol notes: [`bloxchain-reference.md`](./bloxchain-reference.md)
> Network: **Base Sepolia (84532) only.** Golden rule: **every treasury action goes through the Bloxchain account `0xGov`; the vault is `onlyGov`.**

Tick boxes as work lands. Each phase has an **exit gate**. Don't start a phase until the gates it depends on are green.

---

## 0. Progress at a glance

| # | Phase | Depends on | Status |
|---|-------|-----------|--------|
| P0 | Decisions, repo, accounts | — | ⬜ |
| P1 | Bloxchain spike on Base Sepolia | P0 | ✅ (Privy → P5, 24h release queued) |
| P2 | Smart contracts + Foundry tests | P0 (P1 for integration tests) | ✅ (fork test → P3) |
| P3 | Deploy + seed Uniswap v4 pools | P2 | ✅ deployed + seeded (verify pending) |
| P4 | `@notslack/blox` integration library | P1, P3 | ✅ live exit gate passed (readBack 69/69) |
| P5 | Backend core: DB, Identity, Signer, Relayer, Indexer | P4 | ✅ exit gate passed + Privy server wallets (P6 gate 31/31 Privy-signed) |
| P6 | Orchestrator + core flows (§10) | P5 | ✅ + Treasury Guard Hook wired end to end (24h releases pending 2026-12-06) |
| P7 | Portal onboarding (steps 1–9) | P4, P5 | 🟡 wired to the real backend with Privy login; browser run pending |
| P8 | Slack app (production version of agent-mock) | P6 | ⬜ |
| P9 | MCP server + agents (Invoice Bot, Risk Agent) | P6 | ⬜ |
| P10 | E2E, security pass, demo rehearsal | P7, P8, P9 | ⬜ |

**Critical path:** P0 → P1 → P4 → P5 → P6 → P8/P9 → P10.
P2/P3 run **in parallel** with P1 (contracts don't need Bloxchain to compile or unit-test).
P8 UI work can start early by pointing the existing `tests/agent-mock` cards at the mock backend.

---

## P0 · Decisions, repo, accounts

### Decisions to lock before code (from `bloxchain-reference.md` §7.3)
- [ ] **Backup broadcaster:** Meera is recovery, and recovery ≠ broadcaster. Choose one: (a) Meera gets a second wallet as broadcaster, (b) drop the backup broadcaster for the MVP, (c) a separate ops wallet. *Default for MVP: (b).*
- [ ] **Onboarding step 3:** only one broadcaster at mint. Any extra broadcaster is a later request+approve.
- [ ] **Agent kill-switch = `REVOKE_WALLET`**, because gates are permanent. Design roles so that revoking the wallet alone fully disables the agent.
- [ ] **Config batches are instant** (no 24h). Accept for the MVP and have the Risk Agent alert on any guard/role batch. Write this into the threat model.
- [ ] **Agent one-sig path:** a documented deviation from Bloxchain's "a human broadcasts" guidance, bounded by the vault caps.
- [x] **Second stablecoin = `OpenUSD`** (decided 2026-12-05). Replaces the spec's MockUSDT/USDT everywhere on testnet: assets are **USDC, OpenUSD, ETH**. Anyone can mint it (no faucet cap). In Slack/MCP the token is called `OpenUSD`. Mainnet would swap in a real stablecoin.
- [ ] **Pin versions:** `@bloxchain/sdk@2.x`, `@bloxchain/contracts@2.x`, address catalog `createx-v1.1.0`.
- [ ] **Monorepo tooling:** npm workspaces (matches the existing `tests/agent-mock`) + Foundry for contracts.

### Repo layout (target)
```
notSlack/
├─ architecture/            # spec, references, this plan
├─ contracts/               # Foundry: src/, test/, script/
├─ packages/
│  ├─ blox/                 # @notslack/blox — Bloxchain calls, constants, action sets
│  ├─ shared/               # types, token/amount utils, zod schemas, config loader
│  └─ db/                   # Postgres schema + migrations + typed queries
├─ services/
│  ├─ api/                  # Slack Gateway + Identity + Orchestrator (HTTP)
│  ├─ signer/               # Signer Service (Privy) — isolated process
│  ├─ relayer/              # Broadcaster, per-signer nonce queues (BullMQ)
│  ├─ indexer/              # TransactionEvent + vault events → DB + Slack
│  └─ agents/               # Agent Runtime + MCP server
├─ apps/
│  ├─ portal/               # Next.js onboarding
│  └─ slack/                # Bolt app (UI from tests/agent-mock)
├─ spike/                   # P1 throwaway scripts (kept for reference)
└─ tests/                   # existing prototypes (agent-mock, slack-bolt)
```

### Accounts and keys (never commit; `.env.example` only)
- [ ] Base Sepolia RPC (Alchemy/QuickNode) + faucet ETH and USDC for the deployer, relayer and test wallets
- [ ] Privy app: embedded wallets (owner, recovery) + server wallets (team, agents) + authorization keys
- [ ] Slack app (bot `nS Treasury`): signing secret, bot token, slash command `/treasury`, interactivity URL
- [ ] Postgres + Redis (local via docker-compose)
- [ ] Anthropic API key for the agents
- [ ] Chainlink ETH/USD feed address on Base Sepolia (record it in §4.5 of the spec)

**Exit gate:** decisions recorded here, skeleton repo builds (`npm run build`, `forge build`), `.env.example` lists every variable.

---

## P1 · Bloxchain spike (de-risk before vault code)

Done on Base Sepolia on 2026-12-05. Scripts and full results are in `spike/README.md`. Account `0xd95e…e2c9`, vault `0x48Ae…1560` created through it.

- [x] Mint a `BasicAccount` via the official `BasicFactory` from an EOA (16.16M gas). *Privy embedded EOA + passkey still to try in P7.*
- [x] Recovery wallet **can** be a broadcaster (on-chain) and **can** hold GUARDIAN
- [x] `REGISTER_FUNCTION` with **delay-only** (`payLarge`) and **one-sig-only** (`agentSwap`, `pause`, `createBusiness`) action sets
- [x] Allowlist + `executeWithTimeLock` → signed approve end to end, with the right gates per custom role
- [x] **Whitelist a not-yet-deployed address** (the CREATE2-predicted vault)
- [ ] Signed approve from a **Privy server wallet** → P5 (local-key EIP-712 verified fine)
- [x] Signed cancel (veto) on a delayed request
- [x] Vault revert → inner `FAILED`; reason decoded from `TxExecutionResult` (`AboveFastCap()`)
- [x] `isGrantRevocable` = true on our functions; `REVOKE_WALLET` cuts an agent off instantly
- [x] `MAX_BATCH_SIZE` = 200; **gas** (~350–500k per action) is the real limit → 2–3 owner-signed setup batches
- [x] v2 SDK names and handler selectors recorded
- [x] Min time lock 1 day confirmed (account minted with 86,400 s); early approve → `BeforeReleaseTime`
- [ ] Delayed approve after 24h: queued (txId 16), run `spike/08-paylarge-release.ts` after 2026-12-06 13:14 UTC

**Exit gate:** ✅ except Privy signing (moved to P5) and the 24h release (queued). Spec changes: none needed for Meera; setup is 2–3 signatures, not 4 taps total (re-count in P7).

---

## P2 · Smart contracts (`contracts/`, Foundry)

Solidity 0.8.26 (cancun), OpenZeppelin v5.1, Uniswap v4-core v4.0.0. Spec §11.

- [x] `OpenUSD` (`src/test-helpers/OpenUSD.sol`): ERC-20 test stablecoin, name/symbol `OpenUSD`, 6 decimals. **Open mint:** `mint(to, amount)` and `mint(amount)` have no access control. Testnet only.
- [x] `StableOracle`: Chainlink-compatible feed, fixed 1.00 for USDC/USD and OpenUSD/USD (testnet)
- [x] `OracleRouter`: one USD feed per token, staleness check, `quote(tIn, tOut, amt)` handles decimals. Deployer is the owner and sets the feeds.
- [x] `BusinessTreasury`: clone + `initialize(gov, InitConfig)`, per-token `TokenPolicy`, `pay` / `payLarge` / `agentPay` / `agentAutoPay` / `swap` / `agentSwap`, setters, `pause` / `unpause`, daily `spent` buckets, `usedRequest`, `invoicePaid`, native ETH `receive`
- [x] `BusinessFactory`: `predictVault(gov)`, `createBusiness` (msg.sender = gov), CREATE2 clone, `isVault` registry, **fixed supported-asset list** (USDC, OpenUSD, ETH) set at deploy with no setter
- [x] `UniswapV4Adapter`: `onlyVault` (factory registry), typed params, oracle floor, native ETH, calls PoolManager directly (unlock → swap → settle/take), refunds any unfilled input
- [x] Events for the Indexer: `Paid`, `Swapped`, `TokenPolicySet`, `RecipientSet`, `AutoPaySet`, `PoolSet`, `Paused`/`Unpaused`, `BusinessCreated`, `SwapExecuted`

**Ways the code differs from the spec sketch (§11), to carry into P4:**
- Reverts use **custom errors** (e.g. `AboveFastCap()`, `DailyLimit(kind, token)`), not strings. The Indexer decodes them from the ABI.
- Two extra governed setters: **`setAdapter`** and **`setSwapParams`** (slippage ≤ 10%, agent swaps per day). Register both as **DELAY_ONLY** in Bloxchain.
- `InitConfig` sets everything on day one (adapter, slippage, tokens, suppliers, auto-pay caps, pools) in the same transaction as `createBusiness`.
- `setPool` takes the whole `PoolKey` (not a `poolId`) and rejects pools with hooks.
- `swap` and `agentSwap` require the **output** token to be enabled too, and check that the output really came back to the vault.
- Agent payments count against their own bucket **and** the shared daily payment budget.
- The adapter does not use the Universal Router; it calls the v4 PoolManager directly.
- **Only USDC, OpenUSD and ETH can ever be enabled.** `initialize` and `setTokenPolicy` revert with `UnsupportedAsset` for anything else, even when 0xGov calls through the 24h path. Adding an asset means deploying a new factory.

### Must-pass tests (spec §14.1): 72 tests, all passing
- [x] **Invariant:** no non-gov caller ever changes vault state (`VaultInvariant.t.sol`, 8,192 random calls)
- [x] Factory: only gov creates; vault lands at `predictVault`; one vault per gov and per businessId
- [x] Per token: `pay` at cap passes, cap+1 reverts; `payLarge` at/below cap reverts (USDC, OpenUSD, ETH)
- [x] `agentAutoPay`: disabled / not eligible / monthly cap / duplicate invoice / auto cap → revert
- [x] `agentSwap`: non-agent pool / cap / daily budget / 11th swap → revert; output stays in vault
- [x] Native ETH pay and swap both directions; failed ETH send reverts
- [x] Pause blocks every money function
- [x] Only the 3 supported assets: a 4th token is rejected at vault creation and in `setTokenPolicy` (fuzzed), and can't be paid out
- [x] Adapter against a **real v4 PoolManager** (local): ETH↔USDC, stable↔stable, oracle floor, stale oracle, onlyVault, hooks rejected
- [x] Fork test against the live Base Sepolia PoolManager (moved to P3, done)

Coverage: BusinessTreasury 98.7% of lines, Factory 100%, Adapter 100%, overall 96.3%.

**Exit gate:** ✅ `forge test` green incl. the invariant; vault coverage ≥ 90%. The fork test carries over to P3.

---

## P3 · Deploy + seed (Base Sepolia)

Scripts are written and rehearsed end to end on a local fork of Base Sepolia. **The real deploy is waiting on a funded deployer key** (Base Sepolia ETH + ~40 test USDC) in `contracts/.env`.

- [x] Checked live on Base Sepolia (2026-12-05): v4 PoolManager, Circle USDC (6 dec), Chainlink ETH/USD `0x4aDC…7cb1` (fresh, ~$1,330), Bloxchain BasicFactory
- [x] `script/Deploy.s.sol` (+ shared `DeployCore.sol`): OpenUSD → StableOracle → OracleRouter (+feeds) → Treasury impl → Factory (USDC, OpenUSD, ETH) → Adapter → PoolSeeder; writes `deployments/84532.json`
- [x] `src/test-helpers/PoolSeeder.sol`: initialize at the oracle price, add/remove liquidity, `rebalance` (swap to the oracle price, never overshoots), `deviationBps`
- [x] `script/SeedPools.s.sol` (+ shared `SeedCore.sol`): ETH/USDC 0.05%, ETH/OpenUSD 0.05%, USDC/OpenUSD 0.01%, no hooks, at the oracle price
- [x] `script/Rebalance.s.sol`: pulls pools that drift more than 30 bps back to the oracle price
- [x] Fork test `test/fork/BaseSepolia.fork.t.sol` (12 tests, real USDC/Chainlink/PoolManager; run with `RUN_FORK_TESTS=true`)
- [x] Rehearsal on a local anvil fork: Deploy → SeedPools → Rebalance, all pools within 0 bps of the oracle
- [x] **Real deploy** (2026-12-05), addresses in `contracts/deployments/84532.json`:
  OpenUSD `0xdDEceb3220912d2cB1caF8b5EdC96b028B41AA55` · OracleRouter `0xaBadAf7Fae32eC3A1629104EeA51b4dbC5a32B42` · StableOracle `0xABD5E808B125d9DBB49b70e5c609a9fDab99d61B` · BusinessTreasury impl `0x66BeeAbe7666C380587e28458b1D4fe84CD56b28` · BusinessFactory `0x10b9E662F2da3e8CBfA76c9CD07e5Ad2CDF85864` · UniswapV4Adapter `0xca3a47DeBf9ce04dCb0C912a1aC2c29beB85F09b` · PoolSeeder `0x63669aF61461c16AB9aF25FBd67Db832E99EfDe4`
- [x] Real SeedPools run: all 3 pools at 0 bps from the oracle (≈40 USDC + 0.035 ETH used)
- [ ] `--verify` on Basescan (needs `BASESCAN_API_KEY`); copy addresses into `packages/shared/addresses.ts` in P4

**Findings:**
- **ETH/USDC tick spacing is 15, not 10.** A 0.05%/spacing-10 no-hook ETH/USDC pool already exists on Base Sepolia at ~$5,234/ETH (Chainlink: ~$1,330). Our oracle floor would reject every swap through it, so we use our own key.
- **USDC and ETH are the scarce inputs** (faucets). Default seeding uses about 40 USDC + 0.04 ETH. OpenUSD pools get 1M one-sided OpenUSD depth, so:
  - selling USDC/ETH **into OpenUSD** is deep (demo: agent swaps 150 USDC → OpenUSD ✅; 0.4 ETH → OpenUSD ✅)
  - buying ETH/USDC **out of** the pools only works for small amounts unless we seed more faucet ETH/USDC
  - the demo should use the into-OpenUSD direction, or we top up the pools before the demo
- Chainlink ETH/USD max age is set to 6h (testnet updates are irregular); stables 1h.

**Exit gate:** a real vault swap through the adapter succeeds on Base Sepolia for all 3 pools (deep direction). *Proven on the fork; waiting on the real deploy.*

---

## P4 · `@notslack/blox` integration library ✅

Wraps the SDK (spec §12). Pure functions + viem clients; no business logic. Code: `packages/blox` (npm workspaces at the repo root). See its README.

- [x] Constants: addresses, role hashes (keccak; SDK `ROLES` are double-encoded), selectors from the ABI, `TxAction`
- [x] Action sets per function (§12.2): SIGNED, ONE_SIG, DELAY_ONLY for **all 15** governed functions (incl. `setAutoPay`, `setAdapter`, `setSwapParams`)
- [x] `planGuardConfig` → `REGISTER_FUNCTION` + `ADD_TARGET_TO_WHITELIST`, diffed against chain, **split by gas** (not `MAX_BATCH_SIZE`)
- [x] `planRoleConfig(org)` → `CREATE_ROLE`, `ADD_FUNCTION_TO_ROLE` (execution grants **and gates**), `ADD_WALLET`; refuses to widen a conflicting grant
- [x] `createBusinessCall` + one-sig (§12.5), `buildInitConfig` with §7.1 defaults
- [x] Meta-tx builders: `prepareNew` / `prepareExisting` return the raw EIP-712 digest + typed data for Privy; `finalize` verifies the signer
- [x] `request` (`executeWithTimeLock`), `approveAfterDelay`, `cancelOnChain`
- [x] `readBack` — 69 checks: account, guard, roles, permission matrix, vault policy
- [x] `settle` on every write; inner `FAILED` → `InnerFailedError` with decoded vault error; empty data → `OutOfGasOrEmptyRevert`
- [x] 13 unit tests (offline)

**Exit gate ✅ (5 Dec 2026):** `test/live/onboarding.ts` minted a fresh account and ran steps 3, 4, 7, 8 with only the library. `readBack` passed 69/69. Smoke: SIGNED pay COMPLETED, an over-cap pay FAILED and decoded as `AboveFastCap`, and an agent's pause was refused. 0xGov `0x527b…dF1e`, vault `0xd4c9…C6C7`.

**Findings to carry forward:**
- **Explicit outer gas on every executing tx.** `eth_estimateGas` sizes for outer success, and an inner out-of-gas doesn't revert the outer tx, so the first live guard batch went FAILED with empty data. Fixed in `outerGas()`. The P5 Relayer must never estimate these.
- **Owner signs 6 times, not 4:** 2 guard batches, 3 role batches (62 actions at ~400k gas each), and createBusiness. P7 shows one review screen and signs the batches in sequence.
- Not tested live yet: a separate `org.admin` (custom ADMIN_REQUESTER / LARGE_APPROVER roles) and the on-chain approve after 24h (P6 release script, 2026-12-06). agentPay / agentAutoPay / swap flows: covered live in P6.

---

## P5 · Backend core (`services/*`, `packages/db`) ✅

- [x] **DB schema** (spec §13.4) in `packages/db`: `business`, `token_policy`, `member`, `agent`, `request`, `approval`, `execution`, `audit_event` + `indexer_cursor`; SQL migrations; typed queries. Terminal statuses can't be downgraded.
- [x] **Identity:** Slack user / agent API key ↔ wallet (signer ref) ↔ roles ↔ business (`principalBySlack`, `agentByApiKey`, `principalsWithRole`, revoke)
- [x] **Signer Service** (`services/signer`): HMAC-authenticated HTTP; signs **only typed intents** (approve, cancel, one-sig agentSwap/agentAutoPay/pause, on-chain request for pay/payLarge/agentPay/swap) and rebuilds every call itself; gov/vault come from our DB; role + active checks; every signature audited (hash only)
- [x] **Privy backend** (2026-12-06): `privy:<walletId>` refs sign with app-owned Privy server wallets (`@privy-io/node` 0.42.0, raw secp256k1 `sign({ hash })` for the EIP-712 digests, `signTransaction` for on-chain requests). `PRIVY_AUTHORIZATION_KEY` is optional, for key-owned wallets. Local env keys stay behind `SIGNER_ALLOW_LOCAL_KEYS` for dev.
  - Live: `P6_PRIVY=REQUESTER,APPROVER,AGENT` runs the P6 gate with those three on Privy wallets: **31/31** on `p6-live-13`.
- [x] **Relayer** (`services/relayer`): BullMQ, jobId per request+step (no double submit), per-signer mutex (nonces never interleave), 3 attempts with backoff = re-sign with fresh nonce/deadline, gas drip to requesters, explicit outer gas
- [x] **Indexer** (`services/indexer`): polls `TransactionEvent` per account (200-block chunks: our RPC's getLogs cap), **sole writer of COMPLETED/FAILED/CANCELLED**, decodes vault errors, matches one-sig records by broadcast hash, idempotent, emits Slack update jobs
- [x] Audit log for every step (orchestrator stub, signer, relayer, indexer)
- [x] Tests: db 1, shared 2, signer 4, relayer 2, indexer 1 (replays real Base Sepolia logs)

**Exit gate ✅ (5 Dec 2026):** `services/e2e/p5-gate.ts` ran Signer + Relayer + Indexer against the P4 live account: pay 1 OpenUSD → txId 10 **COMPLETED**; pay 6 OpenUSD → txId 11 **FAILED (AboveFastCap)**, both marked by the Indexer, in 18 s.

**Open:** KMS for the relayer key and Privy authorization keys; Redis lock if the relayer is scaled past one process.

---

## P6 · Orchestrator + core flows (spec §10)

Picks the vault function by token + amount + actor. Each flow has an E2E test on Base Sepolia.

- [x] 10.1 Small payment: Sarah requests → Priya one-click → `pay` (and reject = signed cancel)
- [x] 10.2 Large payment: `payLarge` delayed 24h (deadline 72h), veto window, early release refused — **release itself runs 2026-12-06 after 14:22 UTC** (`P6_INDEX=3 npm run release:p6 -w @notslack/e2e`)
- [x] 10.3 Agent payment: `agentPay`, a human approves; agents get 403 on approve
- [x] 10.4 Agent auto-payment: `agentAutoPay`, no human; same invoice → same request; autoCap and supplier monthly cap refused
- [x] 10.5 Agent swap: `agentSwap`, one-sig (OpenUSD → USDC)
- [x] 10.6 Staff swap incl. ETH: `swap` ETH → USDC, Priya approves
- [x] 10.7 Emergency pause (GUARDIAN one-sig), payments refused while paused; unpause requested as a 24h owner tx (release 2026-12-06, same script)
- [x] Veto = signed cancel on a pending `payLarge`
- [x] Config changes as delayed owner requests (`setSwapParams` live; same path for every setter)
- [x] Configurable time lock: chosen at onboarding (1–90 days), changed later by one owner signature (`TIMELOCK_UPDATE`). payLarge deadline = lock + 48h. Shortening is flagged for a Slack alert. `npm run gate:timelock -w @notslack/e2e` passed 10/10 live (2 days → 3 days → 1 day; a pending payLarge kept its release time)

**Exit gate:** all flows pass E2E; every rejection path shows the vault's reason.

**Done 2026-12-05.** `services/e2e/p6-gate.ts`: 23/23 checks in 129 s, on a fresh `p6-live-3` business (owner account index 3, auto-pay on). Each flow goes through Orchestrator HTTP (HMAC for Slack/portal, `Bearer` API key for the agent) → Signer → Relayer → chain → Indexer. Refusals came back with the vault's own reason: DailyLimit, NotSupplier, AboveAgentCap, AboveAutoCap, SupplierMonthlyCap, AboveAgentSwapCap, AboveSwapCap, IsPaused, plus policy refusals (NotApprovable, MissingRole, BeforeReleaseTime).

Design (`services/orchestrator`):
- **Pre-flight:** before signing, `eth_call` the exact vault call as 0xGov and decode the revert. Nothing is signed or spent on a request the vault would refuse.
- **Routing:**
  - Staff: `pay` up to fastCap, `payLarge` above it.
  - Agents: `agentPay` (human approves), `agentAutoPay` (one signature), `agentSwap` (one signature).
  - Staff swap: `swap`. Pools come from `POOLS` by token pair.
- **Owner actions** (setters, unpause, release, owner cancel): the Orchestrator returns unsigned calldata for the portal's passkey (`@notslack/blox` `owner.ts`), then `trackOwnerTx` follows the request to PENDING.
- **Idempotency:** `idempotencyKey` maps to the vault request id. Auto-pay defaults it to the invoice, so a retried agent call finds the existing request instead of paying twice.
- **Onboarding:** steps 3–9 are now a single resumable `onboardBusiness()` in blox (P7 portal will call it).

**Spec review (2026-12-05).** The P6 code was checked against `notSlack Spec v2.docx` (§2, §6.3–6.4, §7, §8.1, §10, §13.3). Five gaps were found and fixed:
- **Veto scope:** VETOER can now veto every delay-only request (payLarge, setters, unpause), as §8.1 requires. Before, only payLarge was vetoable.
- **Risk Agent:** its `veto` and `pause` are now on the agent API (§13.3). Role checks still refuse an agent without VETOER or GUARDIAN.
- **Supplier names:** agents must name a supplier and are refused if they pass an address (§6.4, §13.3).
- **Auto-pay eligibility:** auto-pay only goes to suppliers marked auto-pay eligible (§6.4, §10.4). This is checked before signing, on top of the vault's monthly cap.
- **Views:** the overview now gives what `get_policy` and `list_suppliers` need: every cap, what's left today in each budget, and each auto-pay supplier's remaining monthly allowance.

The extended gate passed 30/30 on `p6-live-7`. New checks: Risk Agent vetoes a pending `setSwapParams` and pauses the vault; Meera can also pause; Invoice Bot is refused veto, pause and addresses.

Findings:
- **ETH pools drift from the oracle.** Both ETH pools read 374 bps under the ETH/USD feed. The pre-flight refused staff ETH swaps with `BelowOracleFloor`, which is correct: no value lost, no approver click wasted. `contracts/script/Rebalance.s.sol` fixed it (about 4 USDC + 5 OpenUSD). Run it before demos. The drift came back within 30 minutes: ETH/USDC was −47 bps against a 50 bps floor, with the live Chainlink feed moving and the thin pools not following. The P10 demo needs a cron rebalance (threshold 30 bps) or a rebalance right before each ETH swap.
- **A pause blocks the rest of a gate run on that vault until tomorrow's unpause.** The gate runs pause last and takes `P6_INDEX` so a rerun uses a fresh business.

### Treasury Guard Hook (added 2026-12-06) ✅

The pool itself now enforces the treasury's trading rules. `TreasuryGuardHook` is a Uniswap v4 hook (`afterInitialize | beforeSwap | afterSwap`, address mined for the permission bits) on our three pools.

| Rule (in `beforeSwap`) | Error |
|---|---|
| Only the wired `UniswapV4Adapter` may swap (plus the testnet `PoolSeeder` for rebalances) | `SwapperNotAllowed` |
| Exact-input only; hookData = `(vault, byAgent)` | `ExactOutputNotAllowed`, `BadHookData` |
| Pool price within 150 bps of Chainlink before a vault swap | `PriceDeviation` |
| Input value ≤ $250k | `SwapTooLarge` |
| One agent swap per vault per 60 s | `AgentCooldown` |
| TWAP: one observation per block, 64 kept, `consult(key, secondsAgo)` | — |

Wiring, end to end:

| Layer | What it does with the hook |
|---|---|
| `BusinessFactory` | `approvedHook` is immutable; new vaults accept pools whose hook is `0` or that hook |
| `BusinessTreasury` | `setPool` / init refuse any other hook (`BadConfig`); passes `byAgent` to the adapter |
| `UniswapV4Adapter` | accepts only plain or approved-hook pools; sends `(vault, byAgent)` as hookData; unwraps v4's `WrappedError` so the hook's own error reaches the vault and 0xGov |
| Deploy | `DeployGuard.s.sol` (mined CREATE2 address, `hook.wire(adapter, seeder)` once), `SeedPools` with `SEED_GUARDED`, `Rebalance` covers guarded pools |
| `@notslack/blox` | `POOLS` = guarded keys, `PLAIN_POOLS` for V1 vaults; `guardReader` (limits, live deviation, agent ready time); `decodeGuardedSwaps`; hook errors in `decodeRevert`; `readBack` checks adapter + allowed guarded pools (73 checks) |
| Orchestrator | routes to the guarded pool first, the plain one for V1 vaults; pre-flight returns the hook's reason before anything is signed; **re-simulates a staff swap at approval**, so a pool that drifted since the request is refused with `PriceDeviation` / `BelowOracleFloor` and stays PENDING instead of failing on-chain; `overview.swapGuard` gives limits, each pool's live deviation and `tradable`, and `agentReadyIn` |
| Indexer | on a COMPLETED `swap` / `agentSwap`, reads the receipt's `GuardedSwap` and stores `amountOut` + `tickAfter` on the request (Slack/MCP can show what the swap actually returned) |

Deployed (Base Sepolia): hook `0x8448…90c0`, factory `0xF2eB…69E5`, adapter `0x1FE9…A96F`. Vaults from `BusinessFactoryV1` keep the V1 adapter and plain pools.

Results: `forge test` 102/102 (17 hook tests, fork tests on the live guarded pools). Gate `p6-live-11` passed 30/30 with both swaps going through guarded pools. With the backend wiring, `p6-live-12` passed **31/31**. The indexer's `amountOut` equalled the vault's USDC gain (998,945 units), `swapGuard` showed the live pools at −18/−18/+12 bps and the agent ready again in 52 s, and the staff ETH swap passed the approval-time re-check.

Findings:
- **Faucet-thin ETH pools.** The guarded ETH/USDC pool holds ~18 USDC. 0.001 ETH moves it ~1%, past the vault's 50 bps slippage, so the gate's staff swap is 0.0001 ETH. Real depth or a narrower range is needed for the demo.
- **Drift is constant.** ETH pools drift 20–200 bps from Chainlink within minutes to hours. Run `Rebalance.s.sol` (`REBALANCE_THRESHOLD_BPS=10`) before a gate or demo; P10 needs a cron rebalance.

---

## P7 · Portal (`main/`, Next.js 16) 🟡

Onboarding steps 1–9 (spec §9). The owner signs everything with their **Privy embedded wallet**; the backend has Privy sign server-side, authorised by the owner's session token, so setup is one click instead of 4+ passkey taps.

**How it fits (2026-12-06):**

```
browser (Privy login) ─ access token ─▶ main/app/api/portal/[action]  (verifies token, looks up email + embedded wallet)
                                         │ HMAC
                                         ▼
                        orchestrator  /portal/<action>  (session, onboard, team, owner changes…)
                                      /v1/<action>      (staff actions as { kind: "privy", userId, email })
```

- [x] 1 Sign up / sign in with Privy (email or Google); an Ethereum embedded wallet for every user (`app/(app)/layout.tsx`, `AuthGate`).
- [x] 2 Rules + tokens · 3 mint · 4 guard · 6 team + agents · 7 roles · 8 createBusiness · 9 read back: `onboard` runs the resumable `onboardBusiness()` in the background; the wizard shows live steps and the real read-back (every check, grouped). A failed run resumes where it stopped.
  - Team members are added **by email** and get app-owned Privy server wallets (signed for by the Signer); they sign in with that email and see the business as members.
  - Agents get Privy server wallets and API keys, shown once.
  - The owner's embedded wallet gets gas from the testnet funder; requesters get a drip.
- [ ] 5 Connect Slack (OAuth): still a placeholder in the wizard (P8).
- [x] Post-launch: token limits and swap settings save as real time-locked owner requests; pending changes show with Cancel / Apply (after the window); add supplier; pause / unpause; time lock change; invite members and add agents (re-runs the role planner, which only signs missing grants); revoke; rotate agent keys; testnet faucet.
- [x] Every page reads live data: dashboard, treasury, requests (approve / reject / veto / release / cancel by role), suppliers, members, agents, settings.
- [x] Local stack: `npm run dev:stack -w @notslack/e2e` (signer, relayer, indexer, orchestrator with the portal API) writes the shared secrets to `main/.env.local`; then `npm run dev` in `main/`.
- [ ] Browser run of a fresh org end to end (needs a human Privy login).
- [ ] Removing an on-chain role after revoke (today revoke stops the member in notSlack; the role stays on-chain).

**Exit gate:** a fresh org (Nimbus Labs, spec §17 config) is fully onboarded from a browser, and `readBack` is green.

---

## P8 · Slack app (`apps/slack`)

Promote the card/modal work from `tests/agent-mock` (layered cards, swap modal, pending/history reads).

- [ ] Gateway: verify signature + timestamp, dedupe retries, ack < 3s, enqueue
- [ ] `/treasury pay | swap | balance | pending | policies | pause`
- [ ] Buttons: Approve, Reject, Veto ✋, Pause auto-pay, View on-chain
- [ ] Live status updates from the Indexer (pending → executing → ✅ / ❌ with reason)
- [ ] Countdown cards for delayed requests; FYI posts for agent auto-actions
- [ ] Config-change alerts (guard/role batches)

**Exit gate:** forged signature / stale timestamp / double click do nothing; all §10 flows can be driven from Slack.

---

## P9 · MCP server + agents (`services/agents`)

- [ ] MCP tools (spec §13.3): `get_balances`, `get_policy`, `list_suppliers`, `request_payment`, `auto_pay`, `swap`, `list_pending`, `veto`, `pause`
- [ ] Per-agent API key → only the tools for its role; names, never addresses
- [ ] **Invoice Bot** (AI_AGENT): reads invoices → `request_payment` / `auto_pay` / `swap`
- [ ] **Risk Agent** (VETOER + GUARDIAN): flags changed supplier addresses, vetoes, pauses, and alerts on config batches
- [ ] Agent runtime holds no secrets; Claude via the Anthropic SDK
- [ ] Disable an agent: revoke the API key + auth key (instant) + `REVOKE_WALLET` (on-chain)

**Exit gate:** a prompt-injection test (an invoice telling the bot to pay a new address) is blocked by the supplier allowlist and flagged by the Risk Agent.

---

## P10 · E2E, security, demo

- [ ] Full threat table (spec §14) walked through; each row has a test or a written justification
- [ ] Golden-rule invariant in CI; contract + service tests in CI
- [ ] Seed the demo state: the 1.5 ETH `payLarge` created **the day before** (24h lock)
- [ ] Rehearse the 3-minute demo script (spec §15.1) twice end to end
- [ ] Fallback recordings of each demo beat

**Exit gate:** demo runs clean twice in a row on Base Sepolia.

---

## Later (out of MVP)
- **Phase 2 · Hardening:** per-agent caps bound to the Bloxchain txId, auto-release bot, approvers claiming their own passkey wallets, EIP-7702 gas sponsorship.
- **Phase 3 · Production:** Base mainnet, real USDT + Chainlink stable feeds, audit of factory/vault/adapter, teams, exports.
- **Never:** any path to the vault that skips Bloxchain; generic execution; leverage; bridging; holding users' keys.

---

## Decision & finding log
| Date | Item | Outcome |
|------|------|---------|
| 2026-12-05 | Bloxchain docs analyzed | See `bloxchain-reference.md` §7.2–7.4 |
| 2026-12-05 | P1 spike done | Recovery can be broadcaster; grants revocable; batches split by gas; SDK ROLES bug |
| 2026-12-05 | Contracts deployed + pools seeded | See P3 addresses |
| 2026-12-05 | P3 scripts + fork test | ETH/USDC uses tick spacing 15; OpenUSD one-sided depth; real deploy waiting on key |
| 2026-12-05 | Assets locked to USDC/OpenUSD/ETH | Factory holds a fixed list; vault rejects any other token |
| 2026-12-05 | P2 contracts done | 72 tests green; deviations from spec §11 listed in P2 |
| 2026-12-05 | MockUSDT renamed | `OpenUSD`, 6 decimals, public `mint` (anyone can mint test tokens) |
| | | |
