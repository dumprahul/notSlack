# notSlack contracts

Foundry project for the notSlack treasury on **Base Sepolia (84532)**.

| Contract | Path | Role |
|---|---|---|
| `BusinessTreasury` | `src/BusinessTreasury.sol` | Per-business vault. Every state change is `onlyGov` (the Bloxchain account). Only USDC, OpenUSD and ETH. |
| `BusinessFactory` | `src/BusinessFactory.sol` | CREATE2 clone per governance account; fixed supported-asset list; `predictVault`, `isVault`. |
| `UniswapV4Adapter` | `src/UniswapV4Adapter.sol` | Vault-only swaps on the v4 PoolManager with an oracle floor. |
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
4. Before a demo, pull drifted pools back to the oracle price:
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
