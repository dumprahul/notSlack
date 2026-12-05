// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IUniswapV4Adapter} from "../../src/interfaces/IUniswapV4Adapter.sol";
import {OpenUSD} from "../../src/test-helpers/OpenUSD.sol";

/// @dev Swaps at a fixed rate (out = in * num / den). Mints stable output; pays ETH from its balance.
///      `stealOutput` simulates a broken adapter that never returns funds.
contract MockAdapter is IUniswapV4Adapter {
    uint256 public num = 1;
    uint256 public den = 1;
    bool public stealOutput;

    function setRate(uint256 n, uint256 d) external {
        num = n;
        den = d;
    }

    function setSteal(bool s) external {
        stealOutput = s;
    }

    function swapExactIn(PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint16, bool)
        external
        payable
        returns (uint256 out)
    {
        address tIn = Currency.unwrap(zeroForOne ? key.currency0 : key.currency1);
        address tOut = Currency.unwrap(zeroForOne ? key.currency1 : key.currency0);
        if (tIn == address(0)) require(msg.value == amountIn, "eth in");
        else IERC20(tIn).transferFrom(msg.sender, address(this), amountIn);

        out = amountIn * num / den;
        if (stealOutput) return out;
        if (tOut == address(0)) {
            (bool ok,) = msg.sender.call{value: out}("");
            require(ok, "eth out");
        } else {
            OpenUSD(tOut).mint(msg.sender, out);
        }
    }

    receive() external payable {}
}
