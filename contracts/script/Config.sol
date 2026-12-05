// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";

/// @notice Fixed Base Sepolia (84532) addresses and our pool keys. Re-check before each deploy.
library BaseSepolia {
    uint256 internal constant CHAIN_ID = 84532;

    address internal constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e; // Circle test USDC, 6 dec
    address internal constant ETH = address(0);
    address internal constant POOL_MANAGER = 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408; // Uniswap v4
    address internal constant STATE_VIEW = 0x571291b572ed32ce6751a2Cb2486EbEe8DEfB9B4;
    address internal constant CHAINLINK_ETH_USD = 0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1;
    address internal constant BLOX_BASIC_FACTORY = 0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8;

    /// @dev ETH/USDC 0.05% with tickSpacing 10 already exists on Base Sepolia at a price far from Chainlink,
    ///      so we use tickSpacing 15 to get a pool whose price we control.
    uint24 internal constant ETH_USDC_FEE = 500;
    int24 internal constant ETH_USDC_SPACING = 15;
    uint24 internal constant ETH_OUSD_FEE = 500;
    int24 internal constant ETH_OUSD_SPACING = 10;
    uint24 internal constant STABLE_FEE = 100;
    int24 internal constant STABLE_SPACING = 1;

    function key(address a, address b, uint24 fee, int24 spacing) internal pure returns (PoolKey memory) {
        return key(a, b, fee, spacing, address(0));
    }

    function key(address a, address b, uint24 fee, int24 spacing, address hook) internal pure returns (PoolKey memory) {
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        return PoolKey(Currency.wrap(c0), Currency.wrap(c1), fee, spacing, IHooks(hook));
    }

    function ethUsdc() internal pure returns (PoolKey memory) {
        return key(ETH, USDC, ETH_USDC_FEE, ETH_USDC_SPACING);
    }

    function ethOusd(address ousd) internal pure returns (PoolKey memory) {
        return key(ETH, ousd, ETH_OUSD_FEE, ETH_OUSD_SPACING);
    }

    function usdcOusd(address ousd) internal pure returns (PoolKey memory) {
        return key(USDC, ousd, STABLE_FEE, STABLE_SPACING);
    }

    // Guarded pools: same pairs, fees and spacings, but run through TreasuryGuardHook (different pool ids).
    function ethUsdc(address hook) internal pure returns (PoolKey memory) {
        return key(ETH, USDC, ETH_USDC_FEE, ETH_USDC_SPACING, hook);
    }

    function ethOusd(address ousd, address hook) internal pure returns (PoolKey memory) {
        return key(ETH, ousd, ETH_OUSD_FEE, ETH_OUSD_SPACING, hook);
    }

    function usdcOusd(address ousd, address hook) internal pure returns (PoolKey memory) {
        return key(USDC, ousd, STABLE_FEE, STABLE_SPACING, hook);
    }
}
