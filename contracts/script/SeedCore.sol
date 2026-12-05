// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolSeeder} from "../src/test-helpers/PoolSeeder.sol";

/// @notice Pool-seeding logic shared by script/SeedPools.s.sol and the fork test.
///         Caller must already hold the tokens and have approved the seeder.
abstract contract SeedCore {
    struct SeedAmounts {
        uint256 ethUsdcEth; // ETH cap for ETH/USDC
        uint256 ethUsdcUsdc; // USDC cap for ETH/USDC (the scarce input)
        uint256 ethOusdEth; // ETH cap for ETH/OpenUSD (in-range part)
        uint256 stableUsdc; // USDC cap for USDC/OpenUSD (in-range part)
        uint256 ousdDepth; // extra one-sided OpenUSD depth in each OpenUSD pool (free to mint)
        int24 volatileRange; // ticks either side of the price
        int24 stableRange;
    }

    /// @dev Defaults sized for faucet budgets (≈40 USDC + 0.04 ETH total).
    function _defaultAmounts() internal pure returns (SeedAmounts memory) {
        return SeedAmounts({
            ethUsdcEth: 0.02 ether,
            ethUsdcUsdc: 20e6,
            ethOusdEth: 0.02 ether,
            stableUsdc: 20e6,
            ousdDepth: 1_000_000e6,
            volatileRange: 2_000, // ≈ ±22%
            stableRange: 50 // ≈ ±0.5%
        });
    }

    function _seedAll(
        PoolSeeder seeder,
        address usdc,
        address ousd,
        PoolKey memory ethUsdc,
        PoolKey memory ethOusd,
        PoolKey memory usdcOusd,
        SeedAmounts memory a
    ) internal {
        // 1) ETH/USDC — both sides are scarce; plain in-range position.
        _inRange(seeder, ethUsdc, a.volatileRange, a.ethUsdcEth, a.ethUsdcUsdc);

        // 2) ETH/OpenUSD — small in-range position + deep OpenUSD for ETH sellers.
        _inRange(seeder, ethOusd, a.volatileRange, a.ethOusdEth, type(uint128).max);
        _oneSidedOusd(seeder, ethOusd, ousd, a.volatileRange, a.ousdDepth);

        // 3) USDC/OpenUSD — small in-range position + deep OpenUSD for USDC sellers.
        bool usdcIs0 = usdc < ousd;
        _inRange(
            seeder,
            usdcOusd,
            a.stableRange,
            usdcIs0 ? a.stableUsdc : type(uint128).max,
            usdcIs0 ? type(uint128).max : a.stableUsdc
        );
        _oneSidedOusd(seeder, usdcOusd, ousd, a.stableRange, a.ousdDepth);
    }

    /// @dev Position around the current (or oracle) price. For ETH pools, amount0 is sent as msg.value.
    function _inRange(PoolSeeder seeder, PoolKey memory key, int24 range, uint256 amount0, uint256 amount1)
        internal
        returns (uint128)
    {
        (int24 center, int24 s) = _center(seeder, key);
        int24 lower = _floor(center - range, s);
        int24 upper = _floor(center + range, s) + s;
        return seeder.seed{value: key.currency0.isAddressZero() ? amount0 : 0}(key, lower, upper, amount0, amount1);
    }

    /// @dev OpenUSD-only position on the side the price moves when someone SELLS the other token for OpenUSD.
    ///      Positions entirely below the price hold only token1; entirely above hold only token0.
    function _oneSidedOusd(PoolSeeder seeder, PoolKey memory key, address ousd, int24 range, uint256 amount)
        internal
        returns (uint128)
    {
        (int24 center, int24 s) = _center(seeder, key);
        int24 below = _floor(center, s); // highest initializable tick ≤ current tick
        if (Currency.unwrap(key.currency1) == ousd) {
            // OpenUSD is token1 → place it below the price.
            return seeder.seed(key, _floor(center - range, s), below, 0, amount);
        } else {
            // OpenUSD is token0 → place it above the price.
            return seeder.seed(key, below + s, _floor(center + range, s) + s, amount, 0);
        }
    }

    function _center(PoolSeeder seeder, PoolKey memory key) internal view returns (int24 center, int24 spacing) {
        uint160 price = seeder.currentSqrtPriceX96(key);
        if (price == 0) price = seeder.oracleSqrtPriceX96(key);
        center = TickMath.getTickAtSqrtPrice(price);
        spacing = key.tickSpacing;
    }

    function _floor(int24 tick, int24 spacing) internal pure returns (int24) {
        int24 q = tick / spacing;
        if (tick < 0 && tick % spacing != 0) q--;
        return q * spacing;
    }
}
