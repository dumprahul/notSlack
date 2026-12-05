// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolKey} from "v4-core/types/PoolKey.sol";

/// @notice Typed swap entry point used by BusinessTreasury. No raw router calldata ever.
interface IUniswapV4Adapter {
    /// @notice Swap exactly `amountIn` of the input currency through `key`.
    ///         Output is sent back to msg.sender (the vault). Reverts below the oracle floor.
    ///         `byAgent` is passed to the pool's guard hook (agent cooldown); ignored for no-hook pools.
    function swapExactIn(PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint16 maxSlippageBps, bool byAgent)
        external
        payable
        returns (uint256 amountOut);
}
