// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {PoolSeeder} from "../src/test-helpers/PoolSeeder.sol";
import {BaseSepolia} from "./Config.sol";
import {SeedCore} from "./SeedCore.sol";

/// @notice Create + fund the three notSlack pools at the oracle price (Chainlink ETH/USD, stables = 1.00).
///         Set SEED_GUARDED=true to seed the TreasuryGuardHook pools instead of the plain ones
///         (needs `TreasuryGuardHook` in deployments/84532.json, i.e. after DeployGuard.s.sol).
///         Defaults fit faucet budgets (~40 USDC + ~0.04 ETH); override with SEED_* env vars.
///         OpenUSD is minted as needed and provides one-sided depth so swaps INTO OpenUSD are deep.
///
///   forge script script/SeedPools.s.sol --rpc-url base_sepolia --broadcast
///   SEED_GUARDED=true forge script script/SeedPools.s.sol --rpc-url base_sepolia --broadcast
contract SeedPools is Script, SeedCore {
    function run() external {
        string memory json = vm.readFile("./deployments/84532.json");
        OpenUSD ousd = OpenUSD(vm.parseJsonAddress(json, ".OpenUSD"));
        PoolSeeder seeder = PoolSeeder(payable(vm.parseJsonAddress(json, ".PoolSeeder")));
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address hook = vm.envOr("SEED_GUARDED", false) ? vm.parseJsonAddress(json, ".TreasuryGuardHook") : address(0);
        PoolKey memory k1 = BaseSepolia.ethUsdc(hook);
        PoolKey memory k2 = BaseSepolia.ethOusd(address(ousd), hook);
        PoolKey memory k3 = BaseSepolia.usdcOusd(address(ousd), hook);

        SeedAmounts memory a = _defaultAmounts();
        a.ethUsdcEth = vm.envOr("SEED_ETH_USDC_ETH", a.ethUsdcEth);
        a.ethUsdcUsdc = vm.envOr("SEED_ETH_USDC_USDC", a.ethUsdcUsdc);
        a.ethOusdEth = vm.envOr("SEED_ETH_OUSD_ETH", a.ethOusdEth);
        a.stableUsdc = vm.envOr("SEED_STABLE_USDC", a.stableUsdc);
        a.ousdDepth = vm.envOr("SEED_OUSD_DEPTH", a.ousdDepth);

        vm.startBroadcast(pk);
        ousd.mint(a.ousdDepth * 3 + 1_000_000e6); // depth for 2 pools + in-range + spare for demos
        IERC20(BaseSepolia.USDC).approve(address(seeder), type(uint256).max);
        ousd.approve(address(seeder), type(uint256).max);
        _seedAll(seeder, BaseSepolia.USDC, address(ousd), k1, k2, k3, a);
        vm.stopBroadcast();

        console2.log("hook", hook);
        console2.log("ETH/USDC deviation bps", seeder.deviationBps(k1));
        console2.log("ETH/OpenUSD deviation bps", seeder.deviationBps(k2));
        console2.log("USDC/OpenUSD deviation bps", seeder.deviationBps(k3));
    }
}
