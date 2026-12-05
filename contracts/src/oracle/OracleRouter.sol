// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {IPriceOracle} from "../interfaces/IPriceOracle.sol";

/// @title OracleRouter
/// @notice Routes each token to a USD price feed (Chainlink ETH/USD, StableOracle for stables)
///         and quotes fair value between two tokens. Native ETH is address(0).
contract OracleRouter is IPriceOracle, Ownable {
    struct Feed {
        AggregatorV3Interface feed;
        uint8 tokenDecimals;
        uint32 maxStaleness; // seconds
    }

    mapping(address token => Feed) public feeds;

    event FeedSet(address indexed token, address feed, uint8 tokenDecimals, uint32 maxStaleness);

    error NoFeed(address token);
    error BadPrice(address token);
    error StalePrice(address token, uint256 updatedAt);

    constructor(address owner_) Ownable(owner_) {}

    function setFeed(address token, AggregatorV3Interface feed, uint8 tokenDecimals, uint32 maxStaleness)
        external
        onlyOwner
    {
        feeds[token] = Feed(feed, tokenDecimals, maxStaleness);
        emit FeedSet(token, address(feed), tokenDecimals, maxStaleness);
    }

    /// @notice USD price of one whole token, scaled to 1e18.
    function priceUsd(address token) public view returns (uint256) {
        Feed memory f = feeds[token];
        if (address(f.feed) == address(0)) revert NoFeed(token);
        (, int256 answer,, uint256 updatedAt,) = f.feed.latestRoundData();
        if (answer <= 0) revert BadPrice(token);
        if (updatedAt > block.timestamp || block.timestamp - updatedAt > f.maxStaleness) {
            revert StalePrice(token, updatedAt);
        }
        return uint256(answer) * 1e18 / (10 ** f.feed.decimals());
    }

    /// @inheritdoc IPriceOracle
    function quote(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256) {
        uint256 pIn = priceUsd(tokenIn);
        uint256 pOut = priceUsd(tokenOut);
        uint8 dIn = feeds[tokenIn].tokenDecimals;
        uint8 dOut = feeds[tokenOut].tokenDecimals;
        // amountOut = amountIn * pIn / pOut, rescaled from dIn to dOut decimals
        return amountIn * pIn * (10 ** dOut) / (pOut * (10 ** dIn));
    }
}
