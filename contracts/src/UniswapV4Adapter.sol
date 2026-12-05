// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IUniswapV4Adapter} from "./interfaces/IUniswapV4Adapter.sol";
import {IPriceOracle} from "./interfaces/IPriceOracle.sol";

interface IVaultRegistry {
    function isVault(address) external view returns (bool);
}

/// @title UniswapV4Adapter
/// @notice Executes exact-input swaps for registered notSlack vaults directly against the v4 PoolManager.
///         - Only vaults created by BusinessFactory may call it.
///         - Typed parameters only; never raw router calldata.
///         - Computes its own price floor from the oracle, so a stale or agent-supplied price can't hurt.
///         - Native ETH is currency address(0). Output always goes back to the calling vault.
contract UniswapV4Adapter is IUniswapV4Adapter, IUnlockCallback, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    address internal constant ETH = address(0);
    uint16 public constant MAX_SLIPPAGE_BPS = 1_000;

    IPoolManager public immutable poolManager;
    IPriceOracle public immutable oracle;
    IVaultRegistry public immutable factory;

    struct CallbackData {
        PoolKey key;
        bool zeroForOne;
        uint256 amountIn;
    }

    event SwapExecuted(
        address indexed vault, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut, uint256 minOut
    );

    error NotVault();
    error NotPoolManager();
    error HooksNotAllowed();
    error BadEthAmount();
    error SlippageTooHigh();
    error BelowOracleFloor(uint256 amountOut, uint256 minOut);
    error EthSendFailed();

    constructor(IPoolManager poolManager_, IPriceOracle oracle_, IVaultRegistry factory_) {
        poolManager = poolManager_;
        oracle = oracle_;
        factory = factory_;
    }

    modifier onlyVault() {
        if (!factory.isVault(msg.sender)) revert NotVault();
        _;
    }

    /// @inheritdoc IUniswapV4Adapter
    function swapExactIn(PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint16 maxSlippageBps)
        external
        payable
        onlyVault
        nonReentrant
        returns (uint256 amountOut)
    {
        if (address(key.hooks) != address(0)) revert HooksNotAllowed();
        if (maxSlippageBps > MAX_SLIPPAGE_BPS) revert SlippageTooHigh();

        address tIn = Currency.unwrap(zeroForOne ? key.currency0 : key.currency1);
        address tOut = Currency.unwrap(zeroForOne ? key.currency1 : key.currency0);

        if (tIn == ETH) {
            if (msg.value != amountIn) revert BadEthAmount();
        } else {
            if (msg.value != 0) revert BadEthAmount();
            IERC20(tIn).safeTransferFrom(msg.sender, address(this), amountIn);
        }

        // Floor comes from the oracle, never from the caller.
        uint256 fair = oracle.quote(tIn, tOut, amountIn);
        uint256 minOut = fair * (10_000 - maxSlippageBps) / 10_000;

        (uint256 spent, uint256 out) =
            abi.decode(poolManager.unlock(abi.encode(CallbackData(key, zeroForOne, amountIn))), (uint256, uint256));
        amountOut = out;
        if (amountOut < minOut) revert BelowOracleFloor(amountOut, minOut);

        _send(tOut, msg.sender, amountOut);
        if (spent < amountIn) _send(tIn, msg.sender, amountIn - spent); // refund unfilled input

        emit SwapExecuted(msg.sender, tIn, tOut, spent, amountOut, minOut);
    }

    /// @dev Runs inside PoolManager.unlock: swap, pay what we owe, take what we're owed.
    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        CallbackData memory d = abi.decode(raw, (CallbackData));

        BalanceDelta delta = poolManager.swap(
            d.key,
            IPoolManager.SwapParams({
                zeroForOne: d.zeroForOne,
                amountSpecified: -int256(d.amountIn), // negative = exact input
                sqrtPriceLimitX96: d.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );

        (int128 inDelta, int128 outDelta) =
            d.zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        uint256 spent = uint256(uint128(-inDelta));
        uint256 out = uint256(uint128(outDelta));
        (Currency cIn, Currency cOut) = d.zeroForOne ? (d.key.currency0, d.key.currency1) : (d.key.currency1, d.key.currency0);

        // Pay the input we owe.
        if (cIn.isAddressZero()) {
            poolManager.settle{value: spent}();
        } else {
            poolManager.sync(cIn);
            IERC20(Currency.unwrap(cIn)).safeTransfer(address(poolManager), spent);
            poolManager.settle();
        }
        // Take the output we're owed.
        poolManager.take(cOut, address(this), out);

        return abi.encode(spent, out);
    }

    function _send(address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        if (token == ETH) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert EthSendFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    /// @dev Receives native ETH from PoolManager.take.
    receive() external payable {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
    }
}
