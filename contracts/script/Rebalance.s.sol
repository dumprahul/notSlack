// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {PoolSeeder} from "../src/test-helpers/PoolSeeder.sol";
import {BaseSepolia} from "./Config.sol";

/// @notice Push any pool that drifted more than REBALANCE_THRESHOLD_BPS back to the oracle price.
///         Run before a demo so swaps clear the adapter's oracle floor and the guard hook's deviation check.
///         Covers the plain pools and, once deployed, the TreasuryGuardHook pools (only the wired PoolSeeder
///         may swap in those, so this must use deployments' current `PoolSeeder`).
///
///   forge script script/Rebalance.s.sol --rpc-url base_sepolia --broadcast
contract Rebalance is Script {
    function run() external {
        string memory json = vm.readFile("./deployments/84532.json");
        OpenUSD ousd = OpenUSD(vm.parseJsonAddress(json, ".OpenUSD"));
        PoolSeeder seeder = PoolSeeder(payable(vm.parseJsonAddress(json, ".PoolSeeder")));
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        int256 threshold = int256(vm.envOr("REBALANCE_THRESHOLD_BPS", uint256(30)));
        uint256 maxEth = vm.envOr("REBALANCE_MAX_ETH", uint256(0.01 ether));
        uint256 maxUsdc = vm.envOr("REBALANCE_MAX_USDC", uint256(20e6));

        vm.startBroadcast(pk);
        ousd.mint(1_000_000e6);
        IERC20(BaseSepolia.USDC).approve(address(seeder), type(uint256).max);
        ousd.approve(address(seeder), type(uint256).max);

        _check(seeder, BaseSepolia.ethUsdc(), threshold, address(ousd), maxEth, maxUsdc, "ETH/USDC");
        _check(seeder, BaseSepolia.ethOusd(address(ousd)), threshold, address(ousd), maxEth, maxUsdc, "ETH/OpenUSD");
        _check(seeder, BaseSepolia.usdcOusd(address(ousd)), threshold, address(ousd), maxEth, maxUsdc, "USDC/OpenUSD");
        if (vm.keyExistsJson(json, ".TreasuryGuardHook")) {
            address hook = vm.parseJsonAddress(json, ".TreasuryGuardHook");
            _check(seeder, BaseSepolia.ethUsdc(hook), threshold, address(ousd), maxEth, maxUsdc, "guarded ETH/USDC");
            _check(seeder, BaseSepolia.ethOusd(address(ousd), hook), threshold, address(ousd), maxEth, maxUsdc, "guarded ETH/OpenUSD");
            _check(seeder, BaseSepolia.usdcOusd(address(ousd), hook), threshold, address(ousd), maxEth, maxUsdc, "guarded USDC/OpenUSD");
        }
        vm.stopBroadcast();
    }

    function _check(
        PoolSeeder seeder,
        PoolKey memory key,
        int256 threshold,
        address ousd,
        uint256 maxEth,
        uint256 maxUsdc,
        string memory name
    ) internal {
        int256 dev = seeder.deviationBps(key);
        console2.log(name); console2.log("  deviation bps", dev);
        if (dev <= threshold && dev >= -threshold) return;

        bool zeroForOne = dev > 0; // pool price above oracle → sell token0
        address tIn = Currency.unwrap(zeroForOne ? key.currency0 : key.currency1);
        uint256 maxIn = tIn == address(0) ? maxEth : (tIn == ousd ? 1_000_000e6 : maxUsdc);
        uint256 spent = seeder.rebalance{value: tIn == address(0) ? maxIn : 0}(key, maxIn);
        console2.log("  rebalanced, spent", spent);
        console2.log("  new deviation bps", seeder.deviationBps(key));
    }
}
