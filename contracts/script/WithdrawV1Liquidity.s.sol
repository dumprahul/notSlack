// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {Position} from "v4-core/libraries/Position.sol";
import {PoolSeeder} from "../src/test-helpers/PoolSeeder.sol";
import {BaseSepolia} from "./Config.sol";

/// @notice TESTNET ONLY. Pulls WITHDRAW_BPS (default 70%) of the deployer's in-range liquidity out of the plain
///         ETH/USDC and USDC/OpenUSD pools (PoolSeederV1), so faucet-limited USDC can seed the guarded pools.
///         The plain pools keep the rest and stay usable for vaults from the V1 factory.
///
///   forge script script/WithdrawV1Liquidity.s.sol --rpc-url base_sepolia --broadcast
contract WithdrawV1Liquidity is Script {
    using StateLibrary for IPoolManager;

    function run() external {
        string memory json = vm.readFile("./deployments/84532.json");
        PoolSeeder seeder = PoolSeeder(payable(vm.parseJsonAddress(json, ".PoolSeederV1")));
        address ousd = vm.parseJsonAddress(json, ".OpenUSD");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        uint256 bps = vm.envOr("WITHDRAW_BPS", uint256(7_000));
        require(bps <= 10_000, "bps");

        vm.startBroadcast(pk);
        // Ranges from the original SeedPools broadcast (in-range positions).
        _withdraw(seeder, BaseSepolia.ethUsdc(), -206865, -202845, deployer, bps, "ETH/USDC");
        _withdraw(seeder, BaseSepolia.usdcOusd(ousd), -50, 51, deployer, bps, "USDC/OpenUSD");
        vm.stopBroadcast();
    }

    function _withdraw(
        PoolSeeder seeder,
        PoolKey memory key,
        int24 lower,
        int24 upper,
        address owner,
        uint256 bps,
        string memory name
    ) internal {
        IPoolManager pm = seeder.poolManager();
        bytes32 positionId = Position.calculatePositionKey(address(seeder), lower, upper, bytes32(uint256(uint160(owner))));
        uint128 liquidity = pm.getPositionLiquidity(key.toId(), positionId);
        uint128 take = uint128(uint256(liquidity) * bps / 10_000);
        console2.log(name);
        console2.log("  position liquidity", liquidity);
        console2.log("  withdrawing", take);
        if (take > 0) seeder.remove(key, lower, upper, take);
    }
}
