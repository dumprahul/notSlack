// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {DeployCore} from "./DeployCore.sol";
import {BaseSepolia} from "./Config.sol";

/// @notice Deploy all notSlack contracts to Base Sepolia and write deployments/84532.json.
///
///   forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast --verify
contract Deploy is Script, DeployCore {
    function run() external returns (Deployment memory d) {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia only");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);

        Params memory p = Params({
            usdc: BaseSepolia.USDC,
            poolManager: BaseSepolia.POOL_MANAGER,
            ethUsdFeed: BaseSepolia.CHAINLINK_ETH_USD,
            ethMaxStaleness: uint32(vm.envOr("ETH_MAX_STALENESS_SEC", uint256(6 hours))),
            stableMaxStaleness: 1 hours,
            oracleOwner: deployer
        });

        vm.startBroadcast(pk);
        d = _deployAll(p);
        vm.stopBroadcast();

        _write(d, deployer);
    }

    function _write(Deployment memory d, address deployer) internal {
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "deployer", deployer);
        vm.serializeAddress(k, "USDC", BaseSepolia.USDC);
        vm.serializeAddress(k, "PoolManager", BaseSepolia.POOL_MANAGER);
        vm.serializeAddress(k, "ChainlinkEthUsd", BaseSepolia.CHAINLINK_ETH_USD);
        vm.serializeAddress(k, "BloxBasicFactory", BaseSepolia.BLOX_BASIC_FACTORY);
        vm.serializeAddress(k, "OpenUSD", address(d.openUSD));
        vm.serializeAddress(k, "StableOracle", address(d.stableOracle));
        vm.serializeAddress(k, "OracleRouter", address(d.oracleRouter));
        vm.serializeAddress(k, "BusinessTreasuryImpl", address(d.treasuryImpl));
        vm.serializeAddress(k, "BusinessFactory", address(d.factory));
        vm.serializeAddress(k, "UniswapV4Adapter", address(d.adapter));
        string memory json = vm.serializeAddress(k, "PoolSeeder", address(d.seeder));
        vm.writeJson(json, "./deployments/84532.json");

        console2.log("OpenUSD           ", address(d.openUSD));
        console2.log("OracleRouter      ", address(d.oracleRouter));
        console2.log("BusinessFactory   ", address(d.factory));
        console2.log("UniswapV4Adapter  ", address(d.adapter));
        console2.log("PoolSeeder        ", address(d.seeder));
        console2.log("written: deployments/84532.json");
    }
}
