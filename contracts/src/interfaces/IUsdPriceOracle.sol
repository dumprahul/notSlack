// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceOracle} from "./IPriceOracle.sol";

/// @notice The parts of OracleRouter the guard hook reads: fair quotes, USD prices and token decimals.
interface IUsdPriceOracle is IPriceOracle {
    /// @notice USD price of one whole token, scaled to 1e18. Reverts if missing or stale.
    function priceUsd(address token) external view returns (uint256);

    /// @notice Feed config per token (OracleRouter's public `feeds` mapping).
    function feeds(address token) external view returns (address feed, uint8 tokenDecimals, uint32 maxStaleness);
}
