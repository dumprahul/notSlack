<div align="center">

# notSlack

### The company treasury that lives in Slack, and can't be robbed by its own bot.

Ask in plain English. Approve with one click. The **rules are enforced on-chain**, by a Bloxchain governed account, a vault, and a Uniswap v4 hook, so no person, no AI agent, and no server of ours can move money outside them.

**ETHGlobal Agentic Markets** · Base Sepolia (84532) · Prize tracks: **Uniswap Foundation** and **Bloxchain Protocol (Particle CS)**

| | |
|---|---|
| Demo video (2–4 min) | **ADD LINK** |
| Live contracts | [Contract addresses](#6-deployed-contracts-and-proof) |
| Developer feedback | [`FEEDBACK.md`](./FEEDBACK.md) |
| Spec and plan | [`architecture/`](./architecture) |

</div>

---

## Contents

1. [The problem](#1-the-problem)
2. [The solution](#2-the-solution)
3. [How it is different](#3-how-it-is-different)
4. [Architecture](#4-architecture)
5. [Prize track: Uniswap Foundation](#5-prize-track-uniswap-foundation)
6. [Deployed contracts and proof](#6-deployed-contracts-and-proof)
7. [Prize track: Bloxchain Protocol](#7-prize-track-bloxchain-protocol)
8. [What we built, piece by piece](#8-what-we-built-piece-by-piece)
9. [Run it yourself](#9-run-it-yourself)
10. [Tests](#10-tests)
11. [Judging criteria checklist](#11-judging-criteria-checklist)
12. [Honest limits](#12-honest-limits)
13. [What is new, what is reused, AI disclosure](#13-what-is-new-what-is-reused-ai-disclosure)

---

## 1. The problem

Picture a small company that holds its money in crypto. It is Sunday night. A supplier sends an invoice. Now watch what happens.

Someone pings the finance lead in a DM. Someone screenshots a wallet. The founder is travelling and holds the only key. So the key gets shared, or a spreadsheet gets trusted, or a payment is approved from a phone in an airport.

That is the **human** problem, and it is old: *one key, one point of failure, no paper trail.*

Now add the new problem. Every team wants AI agents to do this work: read the invoice, pay the supplier, rebalance into stablecoins. But an agent that can spend money is a robot holding your wallet. If it is tricked by a malicious invoice, or simply wrong, **the money is gone and nobody can undo it.**

Teams are stuck choosing between two bad options:

| Option | What goes wrong |
|---|---|
| Give the agent a key | One prompt injection drains the treasury. |
| Keep a human in every step | Nothing is automated, and nobody wants to be the bottleneck. |
| "Rules" in a backend or a dashboard | Rules that live off-chain can be bypassed by a bug, a leaked key, or an insider. |

The real question is: **how do you let people and AI agents move money fast, while making it impossible for any of them to move it wrongly?**

## 2. The solution

notSlack puts the treasury where the team already works, **Slack**, and moves every rule that matters **on-chain**.

- **You talk, it acts.** "Hey, send 100 OpenUSD to Acme." A LangGraph assistant understands you, checks the supplier and the balance, and shows a **Confirm card**. Nothing runs until a human clicks it.
- **Small payments are fast. Big payments wait.** Small ones need one approver's click. Large ones are *time-locked*, so the team and a **Risk Agent** get a window to veto before the owner can release them.
- **AI agents are useful but caged.** An agent can auto-pay a tiny invoice to a pre-approved supplier, once per invoice, under a monthly cap, with no human. It can never name an address, never exceed its cap, never change a rule.
- **The chain is the judge.** Three independent layers refuse bad actions, and our backend is not one of them:

| Layer | Contract | Question it answers |
|---|---|---|
| **Who and when** | Bloxchain governed account (`0xGov`) | Is this person or agent allowed to do this, and must it wait? |
| **How much** | `BusinessTreasury` vault | Is it within the caps, the daily budget, the supplier list? |
| **At what price** | `TreasuryGuardHook` on Uniswap v4 | Is the pool price honest, the trade small enough, the agent not hammering it? |

Our servers only *carry* requests. They hold no authority. If every one of them were compromised, the worst they could do is ask the chain, and the chain would say no.

### The 60-second story

1. The owner signs in on the portal (Privy login, no seed phrase), picks approvers, caps and a time lock, and the app **mints a Bloxchain account, configures its guard and roles, and creates the vault**, all on-chain.
2. They run `/notslack connect` in Slack. The app builds `#ns-approvals`, `#ns-transactions`, `#ns-alerts`, `#ns-agents` and invites each person by role.
3. A teammate types: *"pay Acme 40 USDC for invoice 118."* A card appears in `#ns-approvals`, the finance approver is tagged, one click, done. The vault pays and the receipt posts to the channel.
4. Someone asks for 25,000. The vault refuses the one-click path. It becomes a time-locked request. The Risk Agent flags it. The team can veto. The owner releases it after the lock.
5. An agent tries to swap into a pool whose price was just pushed 5% off Chainlink. **Uniswap's own hook rejects the swap.**

## 3. How it is different

Most "AI treasury" projects put a smart wallet behind a chatbot and call it safe. Here is what we did instead.

| Common approach | notSlack |
|---|---|
| The bot holds a key, or a backend does | **No key at rest anywhere.** Members and agents sign through Privy server wallets behind an isolated Signer service. The owner signs with their own embedded wallet. |
| Rules checked in the backend | Rules **enforced in contracts**. We also pre-flight every call as `0xGov` with `eth_call`, so refusals come back as plain words ("above the fast cap") before gas is spent. |
| One approval flow | **Four payment tiers** (fast, large with veto, agent with approval, agent with no human), each with its own caps and its own on-chain path. |
| Swaps hit a pool and hope | Swaps go through a **custom Uniswap v4 hook** that makes the *pool itself* refuse manipulated prices, oversized trades and agent spam. |
| An LLM calls tools that write | The LLM **cannot write**. It proposes; `guard.ts` validates; a human click executes. |
| A member can't ask for owner-only things | They can **propose**; the owner approves in one click, then it still goes through the time lock. |
| Slack is a notification feed | Slack is the **whole control surface**: cards, modals, App Home, slash commands, role-based channels, and eight working agents. |

Things we think are genuinely new:

1. **A Uniswap v4 hook built for treasuries, not traders.** Adapter-only swapper allowlist, Chainlink deviation gate evaluated *before* the trade, USD ceiling per swap, per-vault agent cooldown, and an on-chain TWAP oracle for free. The hook holds no funds.
2. **Hook-aware adapter.** The adapter passes `(vault, byAgent)` as `hookData` so the hook can tell a human trade from an agent trade, and it **re-throws the hook's custom errors unwrapped**, so the user sees `PriceDeviation(312, 150)` instead of an opaque `WrappedError`.
3. **A Bloxchain recipe for "many actors, one vault."** A permission matrix of six roles, written as data (`roles.ts`), diffed against the chain, split by gas into signable batches, and proven by a **69-check read-back** that the live account matches the design.
4. **Review-before-settle with an AI reviewer.** The Risk Agent holds the `VETOER` and `GUARDIAN` roles: it can stop a time-locked payment or hit the pause switch, and it **cannot pay, approve or release** anything. In Slack it only flags by default; auto-veto and auto-pause are opt-in.
5. **Agents that never see an address.** They name a supplier. The orchestrator resolves it. Auto-pay only goes to suppliers flagged auto-pay, once per invoice reference, under a monthly cap.
6. **A roster of eight agents in Slack** (Invoice Bot, Risk Agent, Recurring Bills, Circuit Breaker, Treasury Reporter, Approval Reminder, Cash-flow Forecaster, Reconciler), listed in every connected workspace.
7. **Failure that explains itself.** Bloxchain marks an out-of-gas inner call as `FAILED` while the outer transaction succeeds. We read the inner record after every write and decode the vault error (`AboveFastCap`, `DailyLimit`, …).

## 4. Architecture

```mermaid
flowchart LR
  subgraph People["People and agents"]
    S["Slack app<br/>Bolt · LangGraph assistant<br/>8 agents"]
    P["Owner portal<br/>Next.js 16 · Privy login"]
    A["AI agents<br/>API key (Bearer)"]
  end

  subgraph Backend["Backend: carries requests, holds no authority"]
    O["Orchestrator<br/>identity · policy · pre-flight (eth_call as 0xGov)"]
    SG["Signer<br/>Privy server wallets<br/>no key at rest"]
    R["Relayer<br/>nonce queues · broadcaster"]
    I["Indexer<br/>events to DB and Slack"]
    DB[("Postgres<br/>Redis")]
  end

  subgraph Chain["Base Sepolia: where the rules live"]
    G["Bloxchain account 0xGov<br/>owner · broadcaster · recovery<br/>6 roles · time lock · guard"]
    V["BusinessTreasury vault<br/>onlyGov · caps · suppliers · daily limits"]
    AD["UniswapV4Adapter<br/>oracle floor"]
    H["TreasuryGuardHook<br/>(v4 hook)"]
    PM["Uniswap v4 PoolManager"]
    OR["OracleRouter<br/>Chainlink"]
  end

  S --> O
  P --> O
  A --> O
  O --> SG
  SG --> R
  R --> G
  G -->|"only caller"| V
  V --> AD
  AD --> PM
  PM --> H
  H --> OR
  AD --> OR
  G -.events.-> I
  V -.events.-> I
  I --> S
  O --- DB
```

### One payment, end to end

```
"pay Acme 40 USDC"
  → LangGraph router → payments specialist → guard.ts checks supplier, amount, balance
  → Confirm card (only the asker's click proceeds)
  → Orchestrator: who is this? what role? → simulate as 0xGov (eth_call) → refuse in plain words, or…
  → Signer asks Privy to sign a Bloxchain meta-transaction digest
  → Relayer broadcasts it → 0xGov checks role + time lock + handler permission
  → 0xGov calls vault.pay(...)  [onlyGov] → vault checks supplier, fastCap, daily limit
  → Indexer sees the events → receipt appears in #ns-transactions
```

### The payment tiers

| Tier | Who | Limit | Path | Human needed |
|---|---|---|---|---|
| `pay` | Staff (REQUESTER) | ≤ `fastCap` | Bloxchain SIGNED path | One FAST_APPROVER click (never your own) |
| `payLarge` | Staff | > `fastCap` | Time-locked request | Veto window (any VETOER, e.g. Risk Agent), then the owner releases |
| `agentPay` | AI agent | ≤ `agentCap` | SIGNED path | One approver click |
| `agentAutoPay` | AI agent | ≤ `autoCap` | ONE_SIG path | **None.** Needs auto-pay on, an auto-pay supplier, a monthly cap, a unique invoice |
| `swap` / `agentSwap` | Staff / agent | `swapCap` / `agentSwapCap` | Through the Treasury Guard pool | Click / none |
| Owner changes | Owner | any setter, unpause | Time-locked, vetoable | Owner signs, then releases after the lock |
| `pause` | Guardian | n/a | One signature | None (a kill switch must be instant) |

### Repository map

```
contracts/            Foundry: vault, factory, v4 adapter, v4 hook, oracles, deploy + seed scripts
packages/blox/        @notslack/blox: all Bloxchain calls (mint, guard, roles, meta-tx, read-back)
packages/db/          Postgres schema, migrations, typed queries
packages/shared/      HMAC request signing shared by services
services/orchestrator HTTP API: identity, policy, pre-flight, requests, portal API
services/signer       Privy-backed signing, isolated, never exposed
services/relayer      Broadcasts signed meta-txs, per-signer nonce queues
services/indexer      Chain events to database and Slack feed
services/slack        Slack app: commands, cards, LangGraph assistant, 8-agent roster
services/e2e          Live gates and demo scripts (run against Base Sepolia)
main/                 Next.js 16 portal and landing page (Privy login, onboarding wizard)
architecture/         Spec v2, build plan, Bloxchain reference, Slack design, contract map
spike/                Day-one scripts that proved the Bloxchain wiring live
tests/                Early prototypes (agent-mock, dashboard, slack-bolt)
```

## 5. Prize track: Uniswap Foundation

> **Uniswap is the market-safety layer of the treasury.** A treasury that can swap is only as safe as the price it swaps at. We built the Uniswap v4 integration so that a manipulated pool, an oversized trade, or a looping agent **cannot** move the company's money, no matter who asks.

### What we built on Uniswap

| # | Uniswap piece | What we did | Where |
|---|---|---|---|
| 1 | **v4 hook** | `TreasuryGuardHook`: `afterInitialize`, `beforeSwap`, `afterSwap`, address mined for the permission bits, deployed through CREATE2 | [`contracts/src/TreasuryGuardHook.sol`](./contracts/src/TreasuryGuardHook.sol) · permissions at [L112](./contracts/src/TreasuryGuardHook.sol#L112) · `beforeSwap` at [L143–L173](./contracts/src/TreasuryGuardHook.sol#L143-L173) · `afterSwap` at [L176](./contracts/src/TreasuryGuardHook.sol#L176) |
| 2 | **v4 PoolManager integration** | `UniswapV4Adapter`: vault-only swaps through `PoolManager.unlock`, settle and take, exact-input, ETH and ERC-20 | [`contracts/src/UniswapV4Adapter.sol`](./contracts/src/UniswapV4Adapter.sol) · `swapExactIn` [L73](./contracts/src/UniswapV4Adapter.sol#L73) · `unlockCallback` [L109](./contracts/src/UniswapV4Adapter.sol#L109) · hook error bubbling [L169](./contracts/src/UniswapV4Adapter.sol#L169) |
| 3 | **Hook-mined deployment** | `HookMiner` finds a CREATE2 salt whose address encodes the hook flags | [`contracts/script/HookMiner.sol`](./contracts/script/HookMiner.sol), [`DeployGuard.s.sol`](./contracts/script/DeployGuard.s.sol) |
| 4 | **v4 pools** | Three pools seeded at the oracle price (ETH/USDC, ETH/OpenUSD, USDC/OpenUSD), plus a rebalancer that pulls drifted pools back | [`contracts/script/SeedPools.s.sol`](./contracts/script/SeedPools.s.sol), [`Rebalance.s.sol`](./contracts/script/Rebalance.s.sol), [`PoolSeeder.sol`](./contracts/src/test-helpers/PoolSeeder.sol) |
| 5 | **Vault ↔ Uniswap wiring** | Vault `swap` / `agentSwap` call the adapter; pools are allow-listed per role; a pool is accepted only if its hook is `address(0)` or the factory's single `approvedHook` | [`BusinessTreasury.sol`](./contracts/src/BusinessTreasury.sol) · `swap` [L303](./contracts/src/BusinessTreasury.sol#L303) · `agentSwap` [L322](./contracts/src/BusinessTreasury.sol#L322) · `_swap` [L343](./contracts/src/BusinessTreasury.sol#L343) · `setPool` [L377](./contracts/src/BusinessTreasury.sol#L377) |
| 6 | **Uniswap-derived TWAP** | The hook stores up to 64 per-block observations per pool and exposes `consult(key, secondsAgo)` | [`TreasuryGuardHook.sol#L219`](./contracts/src/TreasuryGuardHook.sol#L219) |
| 7 | **Product surface** | The orchestrator picks the guarded pool for a pair, re-simulates a staff swap at approval time, and reads the hook's `GuardedSwap` event for the receipt. Slack and the portal show live pool deviation and `agentReadyIn` | [`services/orchestrator/src/orchestrator.ts`](./services/orchestrator/src/orchestrator.ts) (`swap`), [`services/indexer/src`](./services/indexer/src) |

Built against `Uniswap/v4-core` (git submodule at [`contracts/lib/v4-core`](./contracts/lib/v4-core)).

### What the hook enforces

Every one of these is a revert **inside the pool**, so no caller can route around it.

| Rule | Hook step | Error the user sees |
|---|---|---|
| Only our adapter (and the testnet rebalancer) may swap | `beforeSwap` | `SwapperNotAllowed(sender)` |
| Exact-input only; `hookData` must be `(vault, byAgent)` | `beforeSwap` | `ExactOutputNotAllowed`, `BadHookData` |
| Pool price must be within **1.5%** of Chainlink *before* the trade | `beforeSwap` | `PriceDeviation(bps, max)` |
| Swap input value ≤ **$250k** | `beforeSwap` | `SwapTooLarge(usd, max)` |
| One **agent** swap per vault per **60 s** | `beforeSwap` | `AgentCooldown(readyAt)` |
| Record price observation, serve a TWAP | `afterInitialize`, `afterSwap` | n/a |

On top of the hook, the adapter computes its **own floor from the oracle, never from the caller**: `minOut = fair × (1 − slippage)`, and reverts `BelowOracleFloor` if the pool returns less ([`UniswapV4Adapter.sol#L93-L100`](./contracts/src/UniswapV4Adapter.sol#L93-L100)). The vault then checks the output really arrived (`BadSwapOutput`).

### Why this matters for agentic markets

Agents trade fast and repeatedly. The Uniswap hook turns "trust the agent" into "trust the pool": the worst an agent can do per minute is one small, oracle-priced swap that the vault's caps already limit.

### Proof it works

- **Live contracts** on Base Sepolia: [hook](https://sepolia.basescan.org/address/0x844895857149E9AC5Dd9D436659CF608280F90c0), [adapter](https://sepolia.basescan.org/address/0x1FE968181882D1857053D74DD642852B80C0A96F), [PoolManager](https://sepolia.basescan.org/address/0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408).
- **Foundry tests**: [`TreasuryGuardHook.t.sol`](./contracts/test/TreasuryGuardHook.t.sol) (17), [`UniswapV4Adapter.t.sol`](./contracts/test/UniswapV4Adapter.t.sol) (10), plus a vault invariant suite and a Base Sepolia fork test.
- **Live gate**: [`services/e2e/p6-gate.ts`](./services/e2e/p6-gate.ts) checks 10.5 (agent swap through the hook, vault receives exactly the hook's `GuardedSwap.amountOut`), 10.6 (staff swap ETH → USDC with approval), the agent swap cap, the swap cap, and `swapGuard` limits.

### Uniswap qualification checklist

- [x] Public GitHub repository, open-source code ([MIT](./LICENSE))
- [x] [`FEEDBACK.md`](./FEEDBACK.md) at the repo root
- [ ] Submission to the [Uniswap Developer Feedback Form](https://developers.uniswap.org/hackathon-feedback) with the link to `FEEDBACK.md`: **completed by the team at submission** (noted in the write-up)
- [x] README points to the contracts and lines that verify the integration (table above)

## 6. Deployed contracts and proof

**Network: Base Sepolia (chain id 84532).** Explorer: [sepolia.basescan.org](https://sepolia.basescan.org). Source of truth: [`contracts/deployments/84532.json`](./contracts/deployments/84532.json).

### notSlack contracts

| Contract | Address |
|---|---|
| `BusinessFactory` | [`0xF2eB1BF57A4C9e589aDd50237eCF445C729669E5`](https://sepolia.basescan.org/address/0xF2eB1BF57A4C9e589aDd50237eCF445C729669E5) |
| `BusinessTreasury` (implementation) | [`0x85a7E649234C4F0032B5FEE5C6D2bFbaC56E8c54`](https://sepolia.basescan.org/address/0x85a7E649234C4F0032B5FEE5C6D2bFbaC56E8c54) |
| `UniswapV4Adapter` | [`0x1FE968181882D1857053D74DD642852B80C0A96F`](https://sepolia.basescan.org/address/0x1FE968181882D1857053D74DD642852B80C0A96F) |
| `TreasuryGuardHook` | [`0x844895857149E9AC5Dd9D436659CF608280F90c0`](https://sepolia.basescan.org/address/0x844895857149E9AC5Dd9D436659CF608280F90c0) |
| `OracleRouter` | [`0xaBadAf7Fae32eC3A1629104EeA51b4dbC5a32B42`](https://sepolia.basescan.org/address/0xaBadAf7Fae32eC3A1629104EeA51b4dbC5a32B42) |
| `OpenUSD` (open-mint test stablecoin) | [`0xdDEceb3220912d2cB1caF8b5EdC96b028B41AA55`](https://sepolia.basescan.org/address/0xdDEceb3220912d2cB1caF8b5EdC96b028B41AA55) |

### Official Bloxchain deployments we use (`createx-v1.1.0` catalog)

| Contract | Address |
|---|---|
| `BasicFactory` | [`0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8`](https://sepolia.basescan.org/address/0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8) |

Addresses are resolved from `@bloxchain/contracts/official-deployed-addresses.json` at runtime, never hard-coded ([`packages/blox/src/constants.ts`](./packages/blox/src/constants.ts)).

### A complete governed treasury, on-chain (recorded run, 6 Dec 2026)

Business `agent-live`: Bloxchain account [`0x6e28…Be51`](https://sepolia.basescan.org/address/0x6e284519CF19fF231001898e5CDF1704D6AfBe51), vault [`0xC3f8…50Aa`](https://sepolia.basescan.org/address/0xC3f836c0dE8e187Ab69Ba2b9a027A66C8ECc50Aa). All hashes also in [`services/e2e/out/all-hashes.json`](./services/e2e/out/all-hashes.json); re-verify any time with `npx tsx services/e2e/verify-hashes.ts`.

| Step | What happened | Transaction |
|---|---|---|
| 1 | Mint the Bloxchain account | [`0xf395…7ca1`](https://sepolia.basescan.org/tx/0xf395234c3a4797a9da830cde36f4644c94ca78331ab251f416c6912ee3ba7ca1) |
| 2 | Guard config (allowed functions), 2 batches | [`0xdc48…6a98`](https://sepolia.basescan.org/tx/0xdc48f19965d1362073ca43688472d150019853c58d88891d7c56a4977d8c6a98), [`0x60d3…6920`](https://sepolia.basescan.org/tx/0x60d3ec82f649b80e43adaf841f96b11478ac30dc42142832c071e84a16c66920) |
| 3 | Role config (owner, approver, requester, agent, vetoer, guardian), 3 batches | [`0x7596…1a7b`](https://sepolia.basescan.org/tx/0x75962498f71ebd9cd8ed8d493e160a590a58410a8f5e520f02462abcd55d1a7b), [`0x0802…a14f`](https://sepolia.basescan.org/tx/0x080220981a6e142c3a08b80b734ac07b7a10a7c6b0925b59b0e93f8615dba14f), [`0xb90c…8698`](https://sepolia.basescan.org/tx/0xb90cc4d07227b3f796b7308761958a2fc41d8ead40b7c6f4eff586aba0188698) |
| 4 | Create the vault **through** the account | [`0x3b8a…471d`](https://sepolia.basescan.org/tx/0x3b8a5f4381c6647403308bde6264c209a52cc42ffd8780b1d50f3fc50d00471d) |
| 5 | ✅ **Allowed:** agent auto-pays 0.5 OpenUSD, no human | [`0x3b69…9394`](https://sepolia.basescan.org/tx/0x3b69e40875ccb95c3ae6ba4b59770ffe88583e84c6b0f27d19f72c7b38449394) |
| 6 | ✅ **Allowed:** agent requests 1.5 OpenUSD, approver approves | request [`0x1f6b…15b3`](https://sepolia.basescan.org/tx/0x1f6bbee4f45141644413247410dd2ff58f2cd073cd8a8b021d1a55aad51615b3), approve [`0xb77d…0018`](https://sepolia.basescan.org/tx/0xb77da52232d26c2bb40a2dea6624704d4cd97d9783a9210ff585365239900018) |
| 7 | ✅ **Allowed:** staff requests 4 OpenUSD, approver approves | request [`0x5195…7aaa`](https://sepolia.basescan.org/tx/0x5195c5b357c8d1e10c6e3a85ad67944e1a3eac242e20401c83341aed22b47aaa), approve [`0xf2ff…480b`](https://sepolia.basescan.org/tx/0xf2ff8bd078357be52a9d0a07a9c56010783e0a35af13703e4a0811c8433f480b) |
| 8 | ⏳ **Review before settle:** staff requests 20 OpenUSD (above fast cap), time-locked 24 h | [`0x7579…0300`](https://sepolia.basescan.org/tx/0x757909e76307687913ecb095e02b6a48c74dfc06658773dc639b9ac52c6a0300) |
| 9 | 🛑 **Vetoed on-chain** by the Risk Agent, request cancelled | [`0x74af…0746`](https://sepolia.basescan.org/tx/0x74afbf8da8e9d63095be8cbcf1780cada7b1aac8212cf377fa4b0b07ab200746) |

**Rejected actions** (the vault's own errors, from the same run's report in [`services/e2e/out/agent-live-report.json`](./services/e2e/out/agent-live-report.json)). Each call is first simulated against the live contracts as `0xGov`; a revert is returned with the contract's error name:

| Attempt | Refused with |
|---|---|
| Agent pays 3 OpenUSD (cap is 2) | `AboveAgentCap` |
| Agent auto-pays 1.5 OpenUSD (auto cap is 1) | `AboveAutoCap` |
| Staff pays 60 OpenUSD (daily limit 50) | `DailyLimit` |
| Staff pays an address that is not a supplier | `NotSupplier` |
| Agent tries to pay a raw `0x` address | `AddressNotAllowed` |
| Risk Agent (no AI_AGENT role) tries to pay | `MissingRole` |
| One-click approve on a large payment | `NotApprovable` (only the owner can release after the lock) |

The Bloxchain library's live gate also recorded an **on-chain `FAILED` record decoded as `AboveFastCap`**, and an agent's one-signature `pause` refused: see [`packages/blox/README.md`](./packages/blox/README.md).

## 7. Prize track: Bloxchain Protocol

> **Bloxchain is the spine of notSlack.** Every treasury action, a payment, a swap, a pause, a supplier change, is a Bloxchain request that passes through a governed account. The vault is `onlyGov`: **no address except the Bloxchain account can move a single token.** Remove Bloxchain and nothing in this project can act.

### How the project maps to the track brief

| Track direction | What we built |
|---|---|
| **Multi-actor Accounts** | One account, **six roles**: `OWNER`, `GUARDIAN`, `REQUESTER`, `FAST_APPROVER`, `VETOER`, `AI_AGENT`, plus the protected `BROADCASTER` and `RECOVERY`. No single key holds unchecked control. Matrix as data: [`packages/blox/src/roles.ts`](./packages/blox/src/roles.ts). |
| **Review-before-settle** | Routine payments run under pre-approved caps; large payments and every owner change use `executeWithTimeLock`, wait out the time lock, and can be **vetoed or cancelled**. The reviewer can be a human or the Risk Agent. |
| **Coordinated Account fleets** | Every business gets **its own governed account and its own vault**, minted deterministically; the orchestrator, signer, relayer and indexer drive many accounts from one backend, each with its own time lock (1 to 90 days) and role set. |
| **Composable stacks** | Bloxchain guardrails **plus** Uniswap v4 (the hook), Chainlink (oracle), Privy (agent identity and signing), and Slack as the payment-rail UI. |
| **Agents without unchecked keys** | Agents are `AI_AGENT` wallets with caps. Their one-signature path (`agentAutoPay`, `agentSwap`) is bounded by vault caps, and an agent can be disabled by revoking one wallet. |

### Which Bloxchain features we use

| Feature | How we use it | Code |
|---|---|---|
| `BasicFactory` mint | Owner EOA mints the account (~16.16M gas, gas from the SDK) | [`packages/blox/src/account.ts#L26`](./packages/blox/src/account.ts#L26) |
| **GuardController** | Register all 15 vault functions as guarded schemas; allowlist the predicted vault as the only target | [`config.ts`](./packages/blox/src/config.ts) (`planGuardConfig`), [`functions.ts`](./packages/blox/src/functions.ts) |
| **RuntimeRBAC** | Custom roles, per-function permissions, handler gates, broadcaster `EXECUTE_META` bits | [`roles.ts`](./packages/blox/src/roles.ts), [`config.ts`](./packages/blox/src/config.ts) (`planRoleConfig`) |
| **Meta-transactions** | Humans and agents sign a digest; the relayer (the broadcaster) pays gas | [`flows.ts`](./packages/blox/src/flows.ts): `prepareNew` [L115](./packages/blox/src/flows.ts#L115), `signOneSig` [L144](./packages/blox/src/flows.ts#L144), `submitOneSig` [L184](./packages/blox/src/flows.ts#L184) |
| **Time-lock requests** | `payLarge`, setters, `unpause`: request, delay, approve or cancel | [`flows.ts#L204-L228`](./packages/blox/src/flows.ts#L204-L228) (`request`, `approveAfterDelay`, `cancelOnChain`) |
| `TIMELOCK_UPDATE` | The owner changes the account's time lock with one signature | [`flows.ts#L80`](./packages/blox/src/flows.ts#L80) |
| Recovery and broadcaster roles | Recovery can only start an ownership transfer; broadcaster only relays | [`onboard.ts#L46`](./packages/blox/src/onboard.ts#L46) (`onboardBusiness`) |
| Outcome handling | Every write waits, reads the inner record, decodes the vault error | [`outcome.ts`](./packages/blox/src/outcome.ts) (`settle`) |
| Read-back audit | 69 checks that the live account equals the design | [`readback.ts#L67`](./packages/blox/src/readback.ts#L67) |

SDK and contracts pinned exactly: **`@bloxchain/sdk@2.0.2`**, **`@bloxchain/contracts@2.0.0`** (catalog `createx-v1.1.0`), see [`packages/blox/package.json`](./packages/blox/package.json).

### The golden rule, in code

```solidity
// contracts/src/BusinessTreasury.sol#L163
modifier onlyGov() { if (msg.sender != gov) revert OnlyGov(); _; }

// every state-changing function is onlyGov: pay, payLarge, agentPay, agentAutoPay,
// swap, agentSwap, setTokenPolicy, setRecipient, setAutoPay, setPool, setAdapter,
// setSwapParams, pause, unpause
```

The vault's `gov` is the Bloxchain account. `BusinessFactory.createBusiness` sets `msg.sender` (the account) as governance ([`BusinessFactory.sol#L57`](./contracts/src/BusinessFactory.sol#L57)), so the vault itself is created **through** the account.

### Who can do what (the matrix the chain enforces)

| Role | Can | Cannot |
|---|---|---|
| `REQUESTER` | Request `pay`, `payLarge`, `swap` | Approve anything, ever |
| `FAST_APPROVER` | Approve or reject a `pay` / `agentPay` / `swap` (not their own) | Release large payments, change settings |
| `VETOER` (the Risk Agent holds it) | Veto any time-locked request | Pay, approve, release |
| `GUARDIAN` (the Risk Agent holds it) | `pause` in one signature | Unpause (owner only, time-locked) |
| `AI_AGENT` | `agentPay`, `agentAutoPay`, `agentSwap` within agent caps, to named suppliers | Name an address, exceed a cap, change a rule |
| `OWNER` | Release large payments, change setters, unpause, change time lock | Skip the time lock |
| `BROADCASTER` (the relayer) | Relay signed meta-transactions | Sign for anyone |
| `RECOVERY` | Start or cancel an ownership transfer to itself | Anything else |

### Bloxchain qualification checklist

- [x] Built with the public `@bloxchain/contracts` and `@bloxchain/sdk`, addresses taken from the **official deployment catalog**
- [x] Deployed on an officially supported network (**Base Sepolia**) with governed Accounts (see the table in [section 6](#a-complete-governed-treasury-on-chain-recorded-run-6-dec-2026))
- [x] Public GitHub repo with setup ([section 9](#9-run-it-yourself)), architecture ([section 4](#4-architecture)) and explorer / transaction links ([section 6](#6-deployed-contracts-and-proof))
- [ ] 2–4 minute demo video showing **an allowed and a rejected action enforced on-chain**: [see the link at the top](#notslack) (the script below matches the proof above)
- [x] Root-level [`FEEDBACK.md`](./FEEDBACK.md)
- [ ] [Bloxchain Builder Feedback Form](https://forms.gle/DKkTisEkeEeh7nay7) completed with the repo URL and the `FEEDBACK.md` link: **completed by the team at submission** (noted in the write-up)

### Demo video script (2–4 min)

1. **Problem** (20 s): one key, one bot, no brakes.
2. **Onboard** (30 s): portal wizard, then the transaction list: mint, guard, roles, vault.
3. **Allowed** (45 s): in Slack, "pay Acme 40 USDC", Confirm card, approver click, receipt with explorer link.
4. **Rejected** (45 s): agent pays above its cap: `AboveAgentCap`. Staff pays a non-supplier: `NotSupplier`.
5. **Review before settle** (45 s): a 20 OpenUSD payment goes time-locked, the Risk Agent flags it, veto, `CANCELLED` on-chain.
6. **Uniswap guard** (30 s): swap through the hook; show a refused swap with `PriceDeviation`.

## 8. What we built, piece by piece

### Smart contracts (Solidity 0.8.26, Foundry)

- **`BusinessTreasury`**: per-business vault. Holds only USDC, OpenUSD and native ETH. Per-token policy: `fastCap`, `dailyLimit`, `agentCap`, `agentDailyLimit`, `autoCap`, `autoDailyLimit`, `swapCap`, `dailySwapLimit`, `agentSwapCap`, `agentDailySwapLimit`. Supplier allowlist, per-supplier monthly auto-pay cap, invoice-reference de-duplication, request ids that can be used once, deadlines, reentrancy guard.
- **`BusinessFactory`**: EIP-1167 clones with deterministic addresses (`predictVault`), a fixed list of supported assets, one `approvedHook`.
- **`UniswapV4Adapter`**, **`TreasuryGuardHook`**, **`OracleRouter`**: described in [section 5](#5-prize-track-uniswap-foundation).

### Bloxchain library (`@notslack/blox`)

Pure functions plus viem, no keys at rest. Mint, plan guard and role config as diffs split by gas, sign remote digests, submit, settle, and read back. See [`packages/blox/README.md`](./packages/blox/README.md) for the real gotchas we hit (guarded calls and `eth_estimateGas`, ~620k gas per guard action, permissioned views).

### Backend

- **Orchestrator**: turns a request from Slack, an agent or the portal into exactly one vault call. Resolves identity, checks role, simulates as `0xGov`, writes an audit row, hands an intent to the relayer. Refusals come back as `422 { error, reason }` with plain words.
- **Signer**: asks Privy to sign; never exposed publicly.
- **Relayer**: per-signer nonce queues, gas sized as `inner × 1.1 + 1.5M`.
- **Indexer**: reads vault and account events, stores results (for example the hook's `amountOut`), feeds Slack.
- **Postgres + Redis** (Supabase, Upstash): requests, audit log, members, suppliers.

### Slack app (`services/slack`)

- Connect flow with one-time code, auto-created `#ns-*` channels, people linked by email and invited by role.
- Slash commands, modals, App Home, request cards with Approve / Reject / Veto / Release.
- **LangGraph assistant** (`router → specialist ⇄ tools → finish`): Gemini, OpenAI or Claude. Each specialist sees only its own tools, so a balance question cannot move money. Writes pass [`guard.ts`](./services/slack/src/agent/guard.ts) and become Confirm cards.
- **Tagging**: pending requests tag the owner and the right approvers by role.
- **Proposals**: a member asks for an owner-only change; the owner approves in one click.
- **Eight agents** in the roster: Invoice Bot, Risk Agent, Recurring Bills, Circuit Breaker, Treasury Reporter, Approval Reminder, Cash-flow Forecaster, Reconciler.

### Portal and landing page (`main/`, Next.js 16, Privy)

Landing page, Privy login (no seed phrase), onboarding wizard (organization, approvers, caps, time lock, suppliers, agents, Slack), dashboard, requests, members, suppliers, agents, transactions.

## 9. Run it yourself

Prerequisites: Node 22.5+, [Foundry](https://book.getfoundry.sh), a Base Sepolia RPC, a Privy app, a Postgres database, Redis, optionally a Slack app and an LLM key.

```bash
git clone --recurse-submodules https://github.com/dumprahul/notSlack
cd notSlack
npm install                      # npm workspaces
```

**Contracts**

```bash
cd contracts
forge build
forge test                       # unit + invariant; fork tests skip
RUN_FORK_TESTS=true forge test --match-path "test/fork/*" -vv
# redeploy (optional): see contracts/README.md
```

**Backend** (all services in one process for development)

```bash
cp services/.env.example services/.env   # RPC_URL, DATABASE_URL, REDIS_URL, PRIVY_*, RELAYER_KEY, shared secret
npm run dev:stack -w @notslack/e2e
```

**Portal**

```bash
cd main && npm install && npm run dev     # http://localhost:3000, then /configure
```

**Slack app**

```bash
cd services/slack
cp .env.example .env             # SLACK_* tokens, ORCHESTRATOR_URL, GEMINI_API_KEY (or OpenAI / Claude)
npm start
# in Slack, as the owner:  /notslack connect NS-XXXX-XXXX     then:  /notslack help
```

**Reproduce the on-chain run**

```bash
npx tsx services/e2e/verify-hashes.ts            # confirm the recorded txs on Base Sepolia
npm run gate:p6 -w @notslack/e2e                 # full live gate (needs funded keys)
AGENT_API_KEY=nsk_… npm run demo:autopay -w @notslack/e2e -- "Acme Corp" USDC 5
```

## 10. Tests

| Suite | Command | Result |
|---|---|---|
| Contracts (vault, factory, adapter, hook, oracle, invariants) | `cd contracts && forge test` | **89 passed**, 13 fork tests skipped by default |
| Orchestrator (routing, HTTP auth, refusals) | `npm test -w @notslack/orchestrator` | **16 passed** |
| Slack (graph with scripted models, guard, roster, reports) | `npm test -w @notslack/slack` | **26 passed** |
| Bloxchain library | `npm test -w @notslack/blox` | offline unit tests; live gate recorded **69/69** read-back |
| Live gates | `services/e2e/*` | Base Sepolia, funded keys required |

## 11. Judging criteria checklist

| Criterion | How notSlack answers it |
|---|---|
| **Technicality** | Three composed on-chain layers (Bloxchain account, vault, Uniswap v4 hook); a mined hook address; `PoolManager.unlock` adapter with error bubbling; gas-split config batches with a 69-point read-back; Privy-signed meta-transactions; a LangGraph assistant whose writes cannot bypass a human click. |
| **Originality** | A treasury hook that makes the *pool* refuse bad trades; agents bounded by caps and named suppliers; an AI Risk Agent as an on-chain reviewer; a control surface that is Slack itself, with eight agents. |
| **Practicality** | Real onboarding (mint, guard, roles, vault) in minutes; real flows recorded on Base Sepolia with transaction links; the Slack app, portal and orchestrator run against live contracts; honest limits listed below. |
| **Usability (UI/UX/DX)** | Plain-English requests, Confirm cards, role-based channels, tagged approvers, refusals in plain words (not hex), a portal wizard, and for developers a documented library, deployment JSON and runnable gates. |
| **WOW factor** | Type "pay Acme 40 USDC" in Slack, click once, and the receipt arrives with an explorer link; then watch the same system **refuse** a manipulated swap and let a Risk Agent veto a large payment, all enforced by contracts. |

## 12. Honest limits

- **Testnet only** (Base Sepolia). `OpenUSD` is an open-mint test token; the stable oracle is a fixed $1.00 feed; ETH uses Chainlink.
- Testnet pools are faucet-thin. A swap that would move price past the oracle floor reverts by design, so demo swaps are small.
- **One approver is enough.** There is no multi-approver quorum yet.
- The hook's limits are immutable; changing one means deploying a new hook and factory.
- The Slack app serves one workspace per deployment (no multi-workspace OAuth). Agent access is an HTTP API with API keys; a packaged MCP server is future work.
- The Bloxchain `BasicAccount` mint needs an EOA owner and ~16.16M gas, and setup takes five signed batches. The owner signs several times during onboarding.
- Audit: none. Bloxchain core carries its own audit; our contracts do not.

## 13. What is new, what is reused, AI disclosure

**Timeline.** Everything in this repository was started and built during the hackathon: the first commit is **5 Dec 2026**, and the history has **200+ commits** across 5 to 6 Dec (`git log` shows the progression: prototype, spec, contracts, Bloxchain spike, library, backend, hook, portal, Slack app, agents).

**Reused, open source:** Uniswap v4-core, OpenZeppelin Contracts, forge-std (git submodules); `@bloxchain/contracts` and `@bloxchain/sdk`; viem; Next.js; Privy SDKs; Slack Bolt; LangGraph; Postgres and Redis clients.

**New, ours:** everything under `contracts/src`, `contracts/script`, `contracts/test`, `packages/*`, `services/*`, `main/` and `architecture/`.

**Pre-existing work:** none. `spike/` and `tests/` are early prototypes committed during the event and kept as evidence of the path.

**AI tools used.** We used **Claude Code** (Anthropic) throughout as a pair programmer: scaffolding and writing most of the TypeScript services, the Slack app and LangGraph workflow, the portal pages, tests, and this README. Contract design, security rules, the role matrix, the hook's guarantees, the architecture, the decisions in [`architecture/build-plan.md`](./architecture/build-plan.md) and all live deployment and testing were directed and reviewed by the team. Planning artifacts (spec v2, build plan, Bloxchain reference, Slack integration design) are committed in [`architecture/`](./architecture). The LangGraph assistant at runtime uses Gemini, OpenAI or Claude, but **the model can never execute a write**: a human click does.

**Team.** [dumprahul](https://github.com/dumprahul) and OoviyaManickam (commit authors in the git history).

**Secrets.** No keys are committed. `.env` is git-ignored; templates are `.env.example`.

---

<div align="center">

**notSlack**: rules on-chain, work in Slack.

</div>
