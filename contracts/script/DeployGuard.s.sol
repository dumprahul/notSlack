// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {StableOracle} from "../src/oracle/StableOracle.sol";
import {OracleRouter} from "../src/oracle/OracleRouter.sol";
import {Deploy} from "./Deploy.s.sol";
import {BaseSepolia} from "./Config.sol";

/// @notice Upgrade an existing Base Sepolia deployment to the guarded stack: TreasuryGuardHook, new Treasury impl,
///         Factory (approvedHook), Adapter and PoolSeeder. Reuses OpenUSD, StableOracle and OracleRouter, so token
///         balances and prices are unchanged. Old addresses are kept in the JSON with a "V1" suffix (vaults created
///         by the old factory keep working on the old adapter and plain pools).
///
///   forge script script/DeployGuard.s.sol --rpc-url base_sepolia --broadcast
///   then: forge script script/SeedGuardPools.s.sol --rpc-url base_sepolia --broadcast
contract DeployGuard is Deploy {
    function run() external override returns (Deployment memory d) {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia only");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);

        string memory old = vm.readFile("./deployments/84532.json");
        require(!vm.keyExistsJson(old, ".TreasuryGuardHook"), "guard stack already deployed");
        d.openUSD = OpenUSD(vm.parseJsonAddress(old, ".OpenUSD"));
        d.stableOracle = StableOracle(vm.parseJsonAddress(old, ".StableOracle"));
        d.oracleRouter = OracleRouter(vm.parseJsonAddress(old, ".OracleRouter"));
        require(d.oracleRouter.owner() == deployer, "deployer must own OracleRouter");

        Params memory p = Params({
            usdc: BaseSepolia.USDC,
            poolManager: BaseSepolia.POOL_MANAGER,
            ethUsdFeed: BaseSepolia.CHAINLINK_ETH_USD,
            ethMaxStaleness: 0, // unused: feeds already set
            stableMaxStaleness: 0,
            oracleOwner: deployer
        });

        vm.startBroadcast(pk);
        _deployGuardStack(d, p, _defaultGuard(CREATE2_FACTORY, true));
        vm.stopBroadcast();

        string memory k = "deployment";
        _serializeCommon(k, deployer);
        vm.serializeAddress(k, "BusinessTreasuryImplV1", vm.parseJsonAddress(old, ".BusinessTreasuryImpl"));
        vm.serializeAddress(k, "BusinessFactoryV1", vm.parseJsonAddress(old, ".BusinessFactory"));
        vm.serializeAddress(k, "UniswapV4AdapterV1", vm.parseJsonAddress(old, ".UniswapV4Adapter"));
        vm.serializeAddress(k, "PoolSeederV1", vm.parseJsonAddress(old, ".PoolSeeder"));
        string memory json = _serializeGuard(k, d);
        vm.writeJson(json, "./deployments/84532.json");

        console2.log("TreasuryGuardHook ", address(d.guardHook));
        console2.log("BusinessTreasury  ", address(d.treasuryImpl));
        console2.log("BusinessFactory   ", address(d.factory));
        console2.log("UniswapV4Adapter  ", address(d.adapter));
        console2.log("PoolSeeder        ", address(d.seeder));
        console2.log("written: deployments/84532.json");
    }
}
