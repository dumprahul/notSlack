# notSlack contracts

Foundry project for the notSlack treasury on **Base Sepolia (84532)**.

| Contract | Path | Role |
|---|---|---|
| `BusinessTreasury` | `src/BusinessTreasury.sol` | Per-business vault. Every state change is `onlyGov` (the Bloxchain account). Only USDC, OpenUSD and ETH. |
| `BusinessFactory` | `src/BusinessFactory.sol` | CREATE2 clone per governance account; fixed supported-asset list and `approvedHook`; `predictVault`, `isVault`. |
| `UniswapV4Adapter` | `src/UniswapV4Adapter.sol` | Vault-only swaps on the v4 PoolManager with an oracle floor. Plain pools or the factory's approved hook; passes (vault, byAgent) as hookData and re-throws hook errors unwrapped. |
| `TreasuryGuardHook` | `src/TreasuryGuardHook.sol` | Uniswap v4 hook on our pools: adapter-only swaps, pool price within 1.5% of Chainlink before a vault swap, $250k per-swap ceiling, one agent swap per vault per minute, TWAP observations. Holds no funds. |
| `OracleRouter` | `src/oracle/OracleRouter.sol` | Token → USD feed, staleness checks, fair quotes. |
| `StableOracle` | `src/oracle/StableOracle.sol` | Fixed $1.00 feed (testnet). |
| `OpenUSD` | `src/test-helpers/OpenUSD.sol` | Open-mint 6-decimal test stablecoin. Anyone can `mint`. |
| `PoolSeeder` | `src/test-helpers/PoolSeeder.sol` | Testnet tool: create/fund pools at the oracle price; rebalance drifted pools. |

## Build and test
```bash
git submodule update --init --recursive   # first time
forge build
forge test                                 # unit + invariant (fork tests skip)
RUN_FORK_TESTS=true forge test --match-path "test/fork/*" -vv   # live Base Sepolia fork
forge coverage --report summary
```

## Deploy to Base Sepolia
1. `cp .env.example .env` and fill `DEPLOYER_PRIVATE_KEY` (+ `BASESCAN_API_KEY`). Fund the deployer with
   Base Sepolia ETH (Coinbase CDP faucet) and ~40 test USDC (Circle faucet).
2. Deploy (writes `deployments/84532.json`):
   ```bash
   source .env && forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast --verify
   ```
3. Seed the three pools at the oracle price:
   ```bash
   source .env && forge script script/SeedPools.s.sol --rpc-url base_sepolia --broadcast
   ```
   Guarded pools (after step 2 or `DeployGuard`): `SEED_GUARDED=true forge script script/SeedPools.s.sol ...`
4. Before a demo, pull drifted pools back to the oracle price (plain and guarded):
   ```bash
   source .env && forge script script/Rebalance.s.sol --rpc-url base_sepolia --broadcast
   ```

### Pools
| Pool | Fee | Tick spacing | Note |
|---|---|---|---|
| ETH / USDC | 0.05% | **15** | Spacing 10 is already taken on Base Sepolia at a wrong price |
| ETH / OpenUSD | 0.05% | 10 | + one-sided OpenUSD depth |
| USDC / OpenUSD | 0.01% | 1 | + one-sided OpenUSD depth |

Depth on a faucet budget: selling USDC or ETH **into OpenUSD** is deep (OpenUSD is minted).
Buying ETH or USDC **out of** the pools is limited by how much faucet ETH/USDC was seeded;
swaps that would move the price past the oracle floor (0.5%) revert by design.

## Treasury Guard Hook
The pool itself enforces the treasury's trading rules. `TreasuryGuardHook` permissions are
`afterInitialize | beforeSwap | afterSwap`, encoded in its address. The address is mined with `script/HookMiner.sol` and
deployed through the CREATE2 deployer.

| Rule | Where | Error (re-thrown by the adapter) |
|---|---|---|
| Only the wired adapter may swap (plus the testnet `PoolSeeder`, whose rebalances stop at the oracle price) | `beforeSwap` | `SwapperNotAllowed(sender)` |
| Exact-input only; hookData must be `(vault, byAgent)` | `beforeSwap` | `ExactOutputNotAllowed`, `BadHookData` |
| Pool price within `maxDeviationBps` (150) of Chainlink **before** the trade | `beforeSwap` | `PriceDeviation(bps, max)` |
| Input value ≤ `maxSwapUsd` ($250k) | `beforeSwap` | `SwapTooLarge(usd, max)` |
| One agent swap per vault per `agentCooldownSec` (60s) | `beforeSwap` | `AgentCooldown(readyAt)` |
| Record a price observation (≤1 per block, 64 kept) → `consult(key, secondsAgo)` TWAP | `afterInitialize`, `afterSwap` | — |

How it is wired:
- `BusinessFactory.approvedHook` is fixed at deploy.
- Vaults accept a pool only if its hook is `address(0)` or `approvedHook` (`setPool` / init).
- The adapter accepts a pool only on the same terms.
- `hook.wire(adapter, seeder)` runs once, by the deployer. Before that, every swap is refused.

The limits are immutable. Changing one means deploying a new hook and factory.

Upgrading an existing deployment (keeps OpenUSD + OracleRouter, old addresses kept as `*V1`):
```bash
source .env && forge script script/DeployGuard.s.sol --rpc-url base_sepolia --broadcast
source .env && forge script script/WithdrawV1Liquidity.s.sol --rpc-url base_sepolia --broadcast   # testnet: free faucet USDC
source .env && SEED_GUARDED=true SEED_ETH_USDC_USDC=18000000 SEED_STABLE_USDC=8000000 \
  forge script script/SeedPools.s.sol --rpc-url base_sepolia --broadcast
```
Vaults from `BusinessFactoryV1` keep the V1 adapter and the plain pools. The orchestrator uses the guarded pool when the
vault allows it, and the plain pool otherwise.

