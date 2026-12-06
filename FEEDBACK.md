# Developer feedback

Honest notes from building **notSlack** (a Slack-native company treasury on Base Sepolia) with the **Uniswap v4** stack and **Bloxchain Protocol**. Everything below is something we hit while building, and the repo has the evidence: [`architecture/bloxchain-reference.md`](./architecture/bloxchain-reference.md), [`packages/blox/README.md`](./packages/blox/README.md), [`contracts/README.md`](./contracts/README.md) and [`architecture/build-plan.md`](./architecture/build-plan.md) (decision and finding log).

Repository: https://github.com/dumprahul/notSlack

---

## Uniswap (v4)

**What we used:** `v4-core` as a git submodule; `PoolManager.unlock` from our own adapter; a custom hook (`afterInitialize`, `beforeSwap`, `afterSwap`) with a CREATE2-mined address; pools seeded on Base Sepolia (ETH/USDC, ETH/OpenUSD, USDC/OpenUSD); `hookData`; the hook as a TWAP source. Code: [`contracts/src/TreasuryGuardHook.sol`](./contracts/src/TreasuryGuardHook.sol), [`UniswapV4Adapter.sol`](./contracts/src/UniswapV4Adapter.sol), [`contracts/script/HookMiner.sol`](./contracts/script/HookMiner.sol).

### What worked well

- **The hook model is a great fit for treasuries.** Being able to make the *pool itself* reject a swap (price off the oracle, trade too large, agent too frequent) means our safety does not depend on every caller behaving. `hookData` gave us a clean way to tell a human trade from an agent trade.
- **`Hooks.validateHookPermissions` in the hook constructor** catches a wrong address immediately instead of at the first swap.
- **The unlock / settle / take flow** is simple once you have written it once, and having one `PoolManager` for every pool made multi-pool setups cheap.

### Friction we hit

1. **Pool initialisation can be squatted at a wrong price.** On Base Sepolia the ETH/USDC pool at fee 0.05% / tick spacing 10 already existed at a nonsense price, and a pool key cannot be re-initialised. We had to move to **tick spacing 15** to get a clean pool. It would help to have a documented, simple way to check "does this key already exist and at what price" before a seed script runs, and guidance for testnets about squatted pools.
2. **Mining a hook address is the steepest part of the learning curve.** We needed our own `HookMiner` script and CREATE2 deployer wiring. A first-party, copy-pasteable miner for Foundry (with the deployer address caveat spelled out) would save every hook author an hour.
3. **Hook errors get wrapped.** A revert inside a hook reaches the caller as a wrapped error, which is unreadable for end users ("`WrappedError(...)`"). We wrote `_bubble()` in the adapter to re-throw the hook's custom error unwrapped, so users see `PriceDeviation(312, 150)`. A helper in `v4-core` or `v4-periphery` for unwrapping would be valuable.
4. **Circular deployment.** Our hook needs the adapter's address, the adapter needs the factory, and the factory needs the hook (it stores `approvedHook`). We broke the cycle with a one-time `wire(adapter, rebalancer)` call by the deployer. A documented pattern for hooks that must know their router would help.
5. **Native ETH in the unlock callback.** Our pools pair native ETH with ERC-20s, so the adapter has to settle ETH (`msg.value` must equal `amountIn`), take ERC-20 output and refund any unspent input inside one unlock. A short worked example of an exact-input swap with native currency in either position would help.
6. **Testnet liquidity is thin.** With faucet-sized liquidity, a 0.001 ETH swap moved the price about 1%, past a 0.5% oracle floor. A testnet liquidity helper or a documented "how to seed a pool at the oracle price" would make demos far less fragile; we built `PoolSeeder` and `Rebalance.s.sol` for this.
7. **Hook-aware quoting.** We simulate swaps (`eth_call`) at request time and again at approval time because a guarded pool can drift between them. A quoter that surfaces hook reverts with their decoded names would remove the need for our own simulation path.

### Documentation wishes

- A "build a guard hook" tutorial: permissions in the address, `hookData` conventions, errors, deploying with a miner.
- Guidance on **pool-state-independent guards** (oracle-anchored checks in `beforeSwap`) and the gas cost of reading an oracle there.
- A clear statement of which networks have an official `PoolManager`, `StateView` and quoter addresses in one machine-readable file, like the Bloxchain catalog.

---

## Bloxchain Protocol

**What we used:** `@bloxchain/contracts@2.0.0` and `@bloxchain/sdk@2.0.2` (catalog `createx-v1.1.0`, Base Sepolia). `BasicFactory` mint, GuardController (function schemas, target allowlists), RuntimeRBAC (custom roles and per-function permissions), meta-transactions, time-lock requests, approve and cancel, `TIMELOCK_UPDATE`, recovery and broadcaster roles. Code: [`packages/blox/`](./packages/blox).

### What worked well

- **The governance model is exactly the right shape for agents.** "Who may act, which contracts and actions, and what must wait" maps one-to-one onto our payment tiers, and the vault is simply `onlyGov`. We did not have to build an approval engine.
- **`BasicFactory` + official address catalog + SDK** gave us a deterministic, non-custodial account in a few lines, and resolving addresses from the JSON meant no hard-coded constants.
- **Meta-transactions with a separate broadcaster** let our relayer pay gas while humans and agents only sign digests. This is what let us keep keys out of our backend.
- **Time-lock plus cancel** gave us a real "review before settle" flow, including a veto by an AI risk agent, with almost no custom code.
- **Revocable grants and `REVOKE_WALLET`** gave a real agent kill switch.

### Friction we hit (and how we worked around it)

1. **An inner failure does not revert the outer transaction.** If a guarded call runs out of gas, the outer tx succeeds and the inner record becomes `FAILED` with empty data. `eth_estimateGas` converges on exactly that limit. Our first live run hit it on a 19-action guard batch. **Fix:** never let the node size a transaction that executes a guarded call; we send `gas = inner × 1.1 + 1.5M`. This deserves a loud warning in the docs and a gas helper in the SDK.
2. **Gas is the real batch limit, not `MAX_BATCH_SIZE`.** `MAX_BATCH_SIZE` is 200, but guard actions cost about 620k gas and role actions about 400k, and the SDK's `GAS_ENVELOPE.guardConfigBatch` was too small (the symptom was a `FAILED` record with empty data). We split batches by gas: a full setup is 2 guard batches plus 3 role batches, so the owner signs about 6 times.
3. **`ROLES` constants in SDK 2.0.2 are double-encoded.** The built-in role constants did not equal `keccak256(name)`; we compute role hashes ourselves (`roleHash`) and have a test for it. Please check this one.
4. **Docs are pinned to `contracts-v1.0.0` while npm is on major 2.** The docs site and the installed SDK disagreed on some method names and selectors. We re-checked every name against the installed package. A version selector or "this page matches vX" banner would help.
5. **Views are permissioned.** Reading roles and permissions requires calling "as" the owner, so a read-only dashboard needs a trusted reader. We built `BloxReader` with `readAs`. A public, read-only way to audit an account's roles would make explorers and third-party review easier.
6. **Minting needs an EOA owner and about 16.16M gas** (the EIP-7825 cap is 16,777,216), so smart-contract wallets and account abstraction cannot mint. We used a funded EOA for the mint step and Privy embedded wallets afterwards. A note on this limit in the quickstart would save builders from a confusing failure.
7. **"A human broadcasts" guidance versus agents.** For agent auto-pay we use a one-signature path bounded by vault caps. It works, but it is a deliberate deviation, and it would help to have a documented, supported pattern for bounded, agent-initiated one-sig actions.
8. **Protected roles and permanent grants.** 27 of 30 built-in schemas have permanent grants; handler gates are permanent. This is good for security but means role design must be right the first time (our "agent kill switch" had to be designed around `REVOKE_WALLET`). A planning checklist for role design would help.
9. **Grant merging.** The account stores one permission per (role, selector), so overlapping grants must be merged before encoding. Our planner throws instead of silently widening a conflicting grant; a built-in merge helper would be welcome.

### Developer-experience wins we would keep

- The sanity-sdk **idempotent provisioner** (read first, write only what is missing) was the pattern we copied for `planGuardConfig` and `planRoleConfig`.
- Error decoding from `TxExecutionResult` made refusals readable (`AboveFastCap`, `DailyLimit`), which is what lets a Slack user see *why* a payment was refused.

### What we would build next on Bloxchain

- A multi-approver quorum (two finance approvers for large payments).
- Account fleets: one governance account per business unit, coordinated by a parent account.

---

## Overall

Both stacks let us enforce rules **on-chain, outside our servers**, which is the whole point of notSlack. The biggest time sinks were operational, not conceptual: hook-address mining and wrapped errors on the Uniswap side, and gas sizing for guarded calls on the Bloxchain side. Better gas guidance and a few helpers would remove most of the friction on both.
