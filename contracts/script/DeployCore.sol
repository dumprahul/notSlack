// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {IUsdPriceOracle} from "../src/interfaces/IUsdPriceOracle.sol";
import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {BusinessFactory} from "../src/BusinessFactory.sol";
import {UniswapV4Adapter, IVaultRegistry} from "../src/UniswapV4Adapter.sol";
import {TreasuryGuardHook} from "../src/TreasuryGuardHook.sol";
import {OracleRouter} from "../src/oracle/OracleRouter.sol";
import {StableOracle} from "../src/oracle/StableOracle.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {PoolSeeder} from "../src/test-helpers/PoolSeeder.sol";
import {HookMiner} from "./HookMiner.sol";

/// @notice Deployment logic shared by the Deploy scripts and the fork tests.
///         Full order: OpenUSD → StableOracle → OracleRouter (+feeds) → guard stack.
///         Guard stack: Treasury impl → TreasuryGuardHook (CREATE2, mined address) → Factory (assets + hook)
///         → Adapter → PoolSeeder → hook.wire(adapter, seeder).
abstract contract DeployCore {
    struct Params {
        address usdc;
        address poolManager;
        address ethUsdFeed;
        uint32 ethMaxStaleness;
        uint32 stableMaxStaleness;
        address oracleOwner; // must be the account sending these txs (it calls setFeed and hook.wire)
    }

    /// @notice Guard hook limits. Immutable once deployed (a change = a new hook + new factory).
    struct GuardParams {
        address create2Deployer; // forge's CREATE2 factory when broadcasting, the test contract in tests
        bool viaCreate2Factory; // scripts: call the deterministic deployer; tests: `new{salt}` from this contract
        uint16 maxDeviationBps;
        uint256 maxSwapUsd; // 1e18 = $1
        uint32 agentCooldownSec;
    }

    struct Deployment {
        OpenUSD openUSD;
        StableOracle stableOracle;
        OracleRouter oracleRouter;
        BusinessTreasury treasuryImpl;
        BusinessFactory factory;
        UniswapV4Adapter adapter;
        PoolSeeder seeder;
        TreasuryGuardHook guardHook;
    }

    uint160 internal constant GUARD_FLAGS = Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG;

    function _defaultGuard(address create2Deployer, bool viaCreate2Factory) internal pure returns (GuardParams memory) {
        return GuardParams({
            create2Deployer: create2Deployer,
            viaCreate2Factory: viaCreate2Factory,
            maxDeviationBps: 150, // pool must be within 1.5% of Chainlink before a vault swap
            maxSwapUsd: 250_000e18, // one swap never moves more than $250k, whatever the vault's caps say
            agentCooldownSec: 60 // at most one agent swap per vault per minute
        });
    }

    function _deployAll(Params memory p, GuardParams memory g) internal returns (Deployment memory d) {
        d.openUSD = new OpenUSD();
        d.stableOracle = new StableOracle();

        d.oracleRouter = new OracleRouter(p.oracleOwner);
        d.oracleRouter.setFeed(address(0), AggregatorV3Interface(p.ethUsdFeed), 18, p.ethMaxStaleness);
        d.oracleRouter.setFeed(p.usdc, d.stableOracle, 6, p.stableMaxStaleness);
        d.oracleRouter.setFeed(address(d.openUSD), d.stableOracle, 6, p.stableMaxStaleness);

        _deployGuardStack(d, p, g);
    }

    /// @dev Everything that depends on the hook, on top of an existing OpenUSD + OracleRouter.
    function _deployGuardStack(Deployment memory d, Params memory p, GuardParams memory g) internal {
        d.treasuryImpl = new BusinessTreasury();

        bytes memory args = abi.encode(
            IPoolManager(p.poolManager),
            IUsdPriceOracle(address(d.oracleRouter)),
            p.oracleOwner,
            g.maxDeviationBps,
            g.maxSwapUsd,
            g.agentCooldownSec
        );
        bytes memory initCode = abi.encodePacked(type(TreasuryGuardHook).creationCode, args);
        (address predicted, bytes32 salt) = HookMiner.find(g.create2Deployer, GUARD_FLAGS, initCode, 0);
        if (!g.viaCreate2Factory) {
            // Tests: this contract is the CREATE2 deployer.
            d.guardHook = new TreasuryGuardHook{salt: salt}(
                IPoolManager(p.poolManager),
                IUsdPriceOracle(address(d.oracleRouter)),
                p.oracleOwner,
                g.maxDeviationBps,
                g.maxSwapUsd,
                g.agentCooldownSec
            );
        } else {
            // Scripts: the deterministic deployer takes salt ++ initCode and returns the 20-byte address.
            (bool ok, bytes memory ret) = g.create2Deployer.call(abi.encodePacked(salt, initCode));
            require(ok && ret.length == 20, "create2 deploy failed");
            d.guardHook = TreasuryGuardHook(address(bytes20(ret)));
        }
        require(address(d.guardHook) == predicted, "hook address mismatch");

        address[] memory assets = new address[](3);
        assets[0] = p.usdc;
        assets[1] = address(d.openUSD);
        assets[2] = address(0); // native ETH
        d.factory = new BusinessFactory(address(d.treasuryImpl), assets, address(d.guardHook));

        d.adapter = new UniswapV4Adapter(
            IPoolManager(p.poolManager), d.oracleRouter, IVaultRegistry(address(d.factory))
        );
        d.seeder = new PoolSeeder(IPoolManager(p.poolManager), d.oracleRouter);
        d.guardHook.wire(address(d.adapter), address(d.seeder));
    }
}
