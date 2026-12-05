// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {BusinessFactory} from "../src/BusinessFactory.sol";
import {UniswapV4Adapter, IVaultRegistry} from "../src/UniswapV4Adapter.sol";
import {OracleRouter} from "../src/oracle/OracleRouter.sol";
import {StableOracle} from "../src/oracle/StableOracle.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {PoolSeeder} from "../src/test-helpers/PoolSeeder.sol";

/// @notice Deployment logic shared by the Deploy script and the fork test.
///         Order: OpenUSD → StableOracle → OracleRouter (+feeds) → Treasury impl → Factory (USDC, OpenUSD, ETH)
///         → Adapter → PoolSeeder.
abstract contract DeployCore {
    struct Params {
        address usdc;
        address poolManager;
        address ethUsdFeed;
        uint32 ethMaxStaleness;
        uint32 stableMaxStaleness;
        address oracleOwner; // must be the account sending these txs (it calls setFeed)
    }

    struct Deployment {
        OpenUSD openUSD;
        StableOracle stableOracle;
        OracleRouter oracleRouter;
        BusinessTreasury treasuryImpl;
        BusinessFactory factory;
        UniswapV4Adapter adapter;
        PoolSeeder seeder;
    }

    function _deployAll(Params memory p) internal returns (Deployment memory d) {
        d.openUSD = new OpenUSD();
        d.stableOracle = new StableOracle();

        d.oracleRouter = new OracleRouter(p.oracleOwner);
        d.oracleRouter.setFeed(address(0), AggregatorV3Interface(p.ethUsdFeed), 18, p.ethMaxStaleness);
        d.oracleRouter.setFeed(p.usdc, d.stableOracle, 6, p.stableMaxStaleness);
        d.oracleRouter.setFeed(address(d.openUSD), d.stableOracle, 6, p.stableMaxStaleness);

        d.treasuryImpl = new BusinessTreasury();

        address[] memory assets = new address[](3);
        assets[0] = p.usdc;
        assets[1] = address(d.openUSD);
        assets[2] = address(0); // native ETH
        d.factory = new BusinessFactory(address(d.treasuryImpl), assets);

        d.adapter = new UniswapV4Adapter(
            IPoolManager(p.poolManager), d.oracleRouter, IVaultRegistry(address(d.factory))
        );
        d.seeder = new PoolSeeder(IPoolManager(p.poolManager), d.oracleRouter);
    }
}
