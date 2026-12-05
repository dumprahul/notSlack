# notSlack contracts

Foundry project for the notSlack treasury on **Base Sepolia (84532)**.

| Contract | Path | Role |
|---|---|---|
| `BusinessTreasury` | `src/BusinessTreasury.sol` | Per-business vault. Every state change is `onlyGov` (the Bloxchain account). |
| `BusinessFactory` | `src/BusinessFactory.sol` | CREATE2 clone per governance account; `predictVault`, `isVault`. |
| `UniswapV4Adapter` | `src/UniswapV4Adapter.sol` | Vault-only swaps on the v4 PoolManager with an oracle floor. |
| `OracleRouter` | `src/oracle/OracleRouter.sol` | Token → USD feed, staleness checks, fair quotes. |
| `StableOracle` | `src/oracle/StableOracle.sol` | Fixed $1.00 feed (testnet). |
| `OpenUSD` | `src/test-helpers/OpenUSD.sol` | Open-mint 6-decimal test stablecoin. Anyone can `mint`. |

```bash
git submodule update --init --recursive   # first time
forge build
forge test
forge coverage --report summary
```

Copy `.env.example` to `.env` for deploys (P3).
