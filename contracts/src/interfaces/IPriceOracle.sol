// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Fair-value quote used by the swap adapter to compute its price floor.
interface IPriceOracle {
    /// @return amountOut fair amount of `tokenOut` for `amountIn` of `tokenIn` (native ETH = address(0))
    function quote(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256 amountOut);
}
