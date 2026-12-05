// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @title StableOracle
/// @notice Chainlink-compatible feed that always reports 1.00 USD with a fresh timestamp.
/// @dev TESTNET ONLY. Used for USDC/USD and OpenUSD/USD. On mainnet use real Chainlink stable feeds.
contract StableOracle is AggregatorV3Interface {
    int256 public constant ONE_USD = 1e8;

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, ONE_USD, block.timestamp, block.timestamp, 1);
    }
}
