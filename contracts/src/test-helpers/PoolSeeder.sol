// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {OracleRouter} from "../oracle/OracleRouter.sol";

/// @title PoolSeeder
/// @notice TESTNET ONLY. Creates and funds our own no-hook v4 pools at the oracle price, and pushes a
///         drifted pool back to the oracle price. Each caller's liquidity is tracked under its own salt,
///         so only the caller who added a position can remove it.
contract PoolSeeder is IUnlockCallback {
    using SafeERC20 for IERC20;
    using StateLibrary for IPoolManager;

    uint256 internal constant Q96 = 1 << 96;

    IPoolManager public immutable poolManager;
    OracleRouter public immutable oracle;

    enum Action {
        Liquidity,
        Swap
    }

    struct CallbackData {
        Action action;
        address payer;
        PoolKey key;
        int24 tickLower;
        int24 tickUpper;
        int256 liquidityDelta;
        bool zeroForOne;
        uint256 amountIn;
        uint160 sqrtPriceLimitX96;
    }

    event Seeded(PoolId indexed poolId, address indexed by, uint128 liquidity, uint160 sqrtPriceX96);
    event Removed(PoolId indexed poolId, address indexed by, uint128 liquidity);
    event Rebalanced(PoolId indexed poolId, uint160 fromSqrtPriceX96, uint160 toSqrtPriceX96, uint256 amountIn);

    error NotPoolManager();
    error HooksNotAllowed();
    error ZeroLiquidity();

    constructor(IPoolManager poolManager_, OracleRouter oracle_) {
        poolManager = poolManager_;
        oracle = oracle_;
    }

    // ------------------------------------------------------------------ views

    /// @notice The oracle's fair price for a pool, as a v4 sqrtPriceX96 (raw token1 per raw token0).
    function oracleSqrtPriceX96(PoolKey calldata key) public view returns (uint160) {
        address t0 = Currency.unwrap(key.currency0);
        address t1 = Currency.unwrap(key.currency1);
        (,uint8 d0,) = oracle.feeds(t0);
        uint256 one0 = 10 ** d0;
        uint256 out1 = oracle.quote(t0, t1, one0); // raw token1 for one whole token0
        return uint160(Math.sqrt(FullMath.mulDiv(out1, 1 << 192, one0)));
    }

    function currentSqrtPriceX96(PoolKey calldata key) public view returns (uint160 sqrtPriceX96) {
        (sqrtPriceX96,,,) = poolManager.getSlot0(key.toId());
    }

    /// @notice Signed deviation of the pool price from the oracle price, in bps of price.
    function deviationBps(PoolKey calldata key) external view returns (int256) {
        uint256 p = uint256(currentSqrtPriceX96(key));
        uint256 o = uint256(oracleSqrtPriceX96(key));
        // price ratio = (p/o)^2
        uint256 ratio = FullMath.mulDiv(FullMath.mulDiv(p, p, Q96), 10_000, FullMath.mulDiv(o, o, Q96));
        return int256(ratio) - 10_000;
    }

    /// @notice Liquidity obtainable from at most `amount0`/`amount1` in [tickLower, tickUpper] at `sqrtPriceX96`.
    function liquidityForAmounts(
        uint160 sqrtPriceX96,
        int24 tickLower,
        int24 tickUpper,
        uint256 amount0,
        uint256 amount1
    ) public pure returns (uint128) {
        uint256 sA = TickMath.getSqrtPriceAtTick(tickLower);
        uint256 sB = TickMath.getSqrtPriceAtTick(tickUpper);
        uint256 sP = sqrtPriceX96;
        uint256 l;
        if (sP <= sA) {
            l = _l0(sA, sB, amount0);
        } else if (sP < sB) {
            l = Math.min(_l0(sP, sB, amount0), _l1(sA, sP, amount1));
        } else {
            l = _l1(sA, sB, amount1);
        }
        return uint128(l);
    }

    // ------------------------------------------------------------------ actions

    /// @notice Initialize the pool at the oracle price if it doesn't exist, then add liquidity in
    ///         [tickLower, tickUpper] using at most amount0Max/amount1Max from the caller.
    ///         Send ETH as msg.value for an ETH pool; unused ETH is refunded.
    function seed(PoolKey calldata key, int24 tickLower, int24 tickUpper, uint256 amount0Max, uint256 amount1Max)
        external
        payable
        returns (uint128 liquidity)
    {
        if (address(key.hooks) != address(0)) revert HooksNotAllowed();
        uint160 price = currentSqrtPriceX96(key);
        if (price == 0) {
            price = oracleSqrtPriceX96(key);
            poolManager.initialize(key, price);
        }
        liquidity = liquidityForAmounts(price, tickLower, tickUpper, amount0Max, amount1Max);
        if (liquidity == 0) revert ZeroLiquidity();
        // Shave 0.01% so rounding up inside the pool never asks for more than the caller allowed.
        liquidity = liquidity - liquidity / 10_000;

        poolManager.unlock(
            abi.encode(
                CallbackData(Action.Liquidity, msg.sender, key, tickLower, tickUpper, int256(uint256(liquidity)), false, 0, 0)
            )
        );
        _refundEth();
        emit Seeded(key.toId(), msg.sender, liquidity, price);
    }

    /// @notice Remove liquidity the caller previously added (tokens go back to the caller).
    function remove(PoolKey calldata key, int24 tickLower, int24 tickUpper, uint128 liquidity) external {
        poolManager.unlock(
            abi.encode(
                CallbackData(
                    Action.Liquidity, msg.sender, key, tickLower, tickUpper, -int256(uint256(liquidity)), false, 0, 0
                )
            )
        );
        emit Removed(key.toId(), msg.sender, liquidity);
    }

    /// @notice Swap the pool back toward the oracle price, spending at most `maxAmountIn` of whichever
    ///         side is needed. The swap stops exactly at the oracle price (price limit), so it never overshoots.
    function rebalance(PoolKey calldata key, uint256 maxAmountIn) external payable returns (uint256 spent) {
        uint160 from = currentSqrtPriceX96(key);
        uint160 target = oracleSqrtPriceX96(key);
        if (from == target) {
            _refundEth();
            return 0;
        }
        bool zeroForOne = from > target; // price too high → sell token0
        bytes memory res = poolManager.unlock(
            abi.encode(CallbackData(Action.Swap, msg.sender, key, 0, 0, 0, zeroForOne, maxAmountIn, target))
        );
        spent = abi.decode(res, (uint256));
        _refundEth();
        emit Rebalanced(key.toId(), from, currentSqrtPriceX96(key), spent);
    }

    // ------------------------------------------------------------------ callback

    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        CallbackData memory d = abi.decode(raw, (CallbackData));

        BalanceDelta delta;
        if (d.action == Action.Liquidity) {
            (delta,) = poolManager.modifyLiquidity(
                d.key,
                IPoolManager.ModifyLiquidityParams(d.tickLower, d.tickUpper, d.liquidityDelta, bytes32(uint256(uint160(d.payer)))),
                ""
            );
        } else {
            delta = poolManager.swap(
                d.key,
                IPoolManager.SwapParams({
                    zeroForOne: d.zeroForOne,
                    amountSpecified: -int256(d.amountIn),
                    sqrtPriceLimitX96: d.sqrtPriceLimitX96
                }),
                ""
            );
        }

        _settleOrTake(d.key.currency0, d.payer, delta.amount0());
        _settleOrTake(d.key.currency1, d.payer, delta.amount1());

        uint256 spentIn;
        if (d.action == Action.Swap) {
            int128 inDelta = d.zeroForOne ? delta.amount0() : delta.amount1();
            spentIn = uint256(uint128(-inDelta));
        }
        return abi.encode(spentIn);
    }

    // ------------------------------------------------------------------ internals

    function _settleOrTake(Currency c, address payer, int128 amount) internal {
        if (amount < 0) {
            uint256 owed = uint256(uint128(-amount));
            if (c.isAddressZero()) {
                poolManager.settle{value: owed}(); // paid from msg.value held by this contract
            } else {
                poolManager.sync(c);
                IERC20(Currency.unwrap(c)).safeTransferFrom(payer, address(poolManager), owed);
                poolManager.settle();
            }
        } else if (amount > 0) {
            poolManager.take(c, payer, uint256(uint128(amount)));
        }
    }

    function _refundEth() internal {
        uint256 bal = address(this).balance;
        if (bal > 0) {
            (bool ok,) = msg.sender.call{value: bal}("");
            require(ok, "refund");
        }
    }

    function _l0(uint256 a, uint256 b, uint256 amount0) internal pure returns (uint256) {
        if (a > b) (a, b) = (b, a);
        return FullMath.mulDiv(amount0, FullMath.mulDiv(a, b, Q96), b - a);
    }

    function _l1(uint256 a, uint256 b, uint256 amount1) internal pure returns (uint256) {
        if (a > b) (a, b) = (b, a);
        return FullMath.mulDiv(amount1, Q96, b - a);
    }

    receive() external payable {}
}
