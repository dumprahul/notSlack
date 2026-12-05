// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/types/BeforeSwapDelta.sol";
import {IUsdPriceOracle} from "./interfaces/IUsdPriceOracle.sol";

/// @title TreasuryGuardHook
/// @notice Uniswap v4 hook for notSlack's treasury pools. The pool itself enforces the treasury's trading rules:
///         1. Only notSlack's UniswapV4Adapter may swap (plus a testnet rebalancer that only moves the price
///            back to the oracle). Nobody else can trade against, or move, the pools our vaults rely on.
///         2. Before every vault swap, the pool price must be within `maxDeviationBps` of the oracle
///            (Chainlink ETH/USD, stables = 1.00). A drifted or manipulated pool refuses the trade up front.
///         3. Per-swap USD ceiling and a per-vault cooldown between agent swaps: a second line of defence next to
///            the vault's own caps, enforced by the pool.
///         4. After every swap it records a price observation, giving a time-weighted average tick (TWAP)
///            that is independent of Chainlink.
/// @dev Holds no funds and returns no deltas: it can only allow or refuse a swap, never change its amounts.
///      Permissions (encoded in the address bits): afterInitialize, beforeSwap, afterSwap.
///      The vault identity arrives as hookData, which is trusted only because `sender` is the adapter, and the
///      adapter only accepts calls from vaults created by BusinessFactory.
contract TreasuryGuardHook is IHooks {
    using StateLibrary for IPoolManager;

    uint256 internal constant Q96 = 1 << 96;
    /// @notice Observations kept per pool (one per block at most).
    uint16 public constant CARDINALITY = 64;

    IPoolManager public immutable poolManager;
    IUsdPriceOracle public immutable oracle;
    address public immutable deployer;
    /// @notice Max |pool price − oracle price| before a vault swap, in bps of price.
    uint16 public immutable maxDeviationBps;
    /// @notice Max input value of one vault swap, in USD (1e18 = $1).
    uint256 public immutable maxSwapUsd;
    /// @notice Min seconds between two agent swaps of the same vault.
    uint32 public immutable agentCooldownSec;

    /// @notice Set once by `wire`. Before that, every swap is refused.
    address public adapter;
    /// @notice Testnet PoolSeeder (rebalance toward the oracle). address(0) on mainnet.
    address public rebalancer;

    struct Observation {
        uint32 timestamp;
        int24 tick; // tick in effect from `timestamp` until the next observation
        int56 tickCumulative; // sum of tick × seconds up to `timestamp`
    }

    mapping(PoolId => Observation[CARDINALITY]) internal _observations;
    mapping(PoolId => uint16) public observationIndex; // slot of the latest observation
    mapping(PoolId => uint16) public observationCount; // how many slots are filled (≤ CARDINALITY)
    mapping(address vault => uint256) public lastAgentSwapAt;

    event Wired(address adapter, address rebalancer);
    event GuardedSwap(
        address indexed vault,
        PoolId indexed poolId,
        bool byAgent,
        uint256 amountIn,
        uint256 amountOut,
        int24 tickAfter
    );

    error NotPoolManager();
    error NotDeployer();
    error AlreadyWired();
    error BadConfig();
    error HookNotImplemented();
    error SwapperNotAllowed(address sender);
    error ExactOutputNotAllowed();
    error BadHookData();
    error PriceDeviation(int256 deviationBps, uint16 maxDeviationBps);
    error SwapTooLarge(uint256 usdValue, uint256 maxSwapUsd);
    error AgentCooldown(uint256 readyAt);
    error NoObservations();
    error ObservationTooOld(uint32 target, uint32 oldest);

    constructor(
        IPoolManager poolManager_,
        IUsdPriceOracle oracle_,
        address deployer_,
        uint16 maxDeviationBps_,
        uint256 maxSwapUsd_,
        uint32 agentCooldownSec_
    ) {
        if (maxDeviationBps_ == 0 || maxDeviationBps_ > 1_000 || maxSwapUsd_ == 0 || deployer_ == address(0)) {
            revert BadConfig();
        }
        poolManager = poolManager_;
        oracle = oracle_;
        deployer = deployer_;
        maxDeviationBps = maxDeviationBps_;
        maxSwapUsd = maxSwapUsd_;
        agentCooldownSec = agentCooldownSec_;
        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());
    }

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    function getHookPermissions() public pure returns (Hooks.Permissions memory p) {
        p.afterInitialize = true;
        p.beforeSwap = true;
        p.afterSwap = true;
    }

    /// @notice One-time wiring, done by the deployer right after the adapter exists (the adapter's address
    ///         depends on the factory, which depends on this hook, so it can't be a constructor argument).
    function wire(address adapter_, address rebalancer_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (adapter != address(0)) revert AlreadyWired();
        if (adapter_ == address(0)) revert BadConfig();
        adapter = adapter_;
        rebalancer = rebalancer_;
        emit Wired(adapter_, rebalancer_);
    }

    // ------------------------------------------------------------------ hooks

    function afterInitialize(address, PoolKey calldata key, uint160, int24 tick)
        external
        onlyPoolManager
        returns (bytes4)
    {
        PoolId id = key.toId();
        _observations[id][0] = Observation(uint32(block.timestamp), tick, 0);
        observationIndex[id] = 0;
        observationCount[id] = 1;
        return IHooks.afterInitialize.selector;
    }

    function beforeSwap(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        bytes calldata hookData
    ) external onlyPoolManager returns (bytes4, BeforeSwapDelta, uint24) {
        // The rebalancer only pushes the price back toward the oracle (its swaps stop at the oracle price).
        if (sender != rebalancer || sender == address(0)) {
            if (sender != adapter || sender == address(0)) revert SwapperNotAllowed(sender);
            if (params.amountSpecified >= 0) revert ExactOutputNotAllowed();
            if (hookData.length != 64) revert BadHookData();
            (address vault, bool byAgent) = abi.decode(hookData, (address, bool));

            int256 dev = deviationBps(key);
            if (dev > int256(uint256(maxDeviationBps)) || -dev > int256(uint256(maxDeviationBps))) {
                revert PriceDeviation(dev, maxDeviationBps);
            }

            address tIn = Currency.unwrap(params.zeroForOne ? key.currency0 : key.currency1);
            uint256 usd = usdValue(tIn, uint256(-params.amountSpecified));
            if (usd > maxSwapUsd) revert SwapTooLarge(usd, maxSwapUsd);

            if (byAgent) {
                uint256 last = lastAgentSwapAt[vault];
                if (last != 0 && block.timestamp < last + agentCooldownSec) {
                    revert AgentCooldown(last + agentCooldownSec);
                }
                lastAgentSwapAt[vault] = block.timestamp;
            }
        }
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    function afterSwap(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) external onlyPoolManager returns (bytes4, int128) {
        PoolId id = key.toId();
        (, int24 tick,,) = poolManager.getSlot0(id);
        _write(id, tick);

        if (sender == adapter && sender != address(0)) {
            (address vault, bool byAgent) = abi.decode(hookData, (address, bool));
            (int128 inDelta, int128 outDelta) =
                params.zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
            emit GuardedSwap(vault, id, byAgent, uint256(uint128(-inDelta)), uint256(uint128(outDelta)), tick);
        }
        return (IHooks.afterSwap.selector, 0);
    }

    // ------------------------------------------------------------------ views

    /// @notice Signed deviation of the pool price from the oracle price, in bps (+ = pool above oracle).
    function deviationBps(PoolKey calldata key) public view returns (int256) {
        address t0 = Currency.unwrap(key.currency0);
        address t1 = Currency.unwrap(key.currency1);
        (, uint8 d0,) = oracle.feeds(t0);
        uint256 one0 = 10 ** d0;
        // Oracle price as raw token1 per raw token0, in Q96.
        uint256 oracleX96 = FullMath.mulDiv(oracle.quote(t0, t1, one0), Q96, one0);
        (uint160 sqrtP,,,) = poolManager.getSlot0(key.toId());
        uint256 poolX96 = FullMath.mulDiv(sqrtP, sqrtP, Q96);
        return int256(FullMath.mulDiv(poolX96, 10_000, oracleX96)) - 10_000;
    }

    /// @notice USD value (1e18 = $1) of `amount` raw units of `token`, at the oracle price.
    function usdValue(address token, uint256 amount) public view returns (uint256) {
        (, uint8 d,) = oracle.feeds(token);
        return FullMath.mulDiv(amount, oracle.priceUsd(token), 10 ** d);
    }

    /// @notice Time-weighted average tick over the last `secondsAgo` seconds (0 = current tick).
    ///         Rounds toward negative infinity, like Uniswap's OracleLibrary.
    function consult(PoolKey calldata key, uint32 secondsAgo) external view returns (int24 meanTick) {
        PoolId id = key.toId();
        if (observationCount[id] == 0) revert NoObservations();
        if (secondsAgo == 0) {
            (, meanTick,,) = poolManager.getSlot0(id);
            return meanTick;
        }
        uint32 now_ = uint32(block.timestamp);
        int56 delta = _cumulativeAt(id, now_) - _cumulativeAt(id, now_ - secondsAgo);
        int56 span = int56(uint56(secondsAgo));
        meanTick = int24(delta / span);
        if (delta < 0 && delta % span != 0) meanTick--;
    }

    function observation(PoolKey calldata key, uint16 i) external view returns (Observation memory) {
        return _observations[key.toId()][i % CARDINALITY];
    }

    // ------------------------------------------------------------------ internals

    function _write(PoolId id, int24 tick) internal {
        uint16 count = observationCount[id];
        uint32 now_ = uint32(block.timestamp);
        if (count == 0) {
            _observations[id][0] = Observation(now_, tick, 0);
            observationCount[id] = 1;
            return;
        }
        uint16 i = observationIndex[id];
        Observation storage last = _observations[id][i];
        if (last.timestamp == now_) {
            last.tick = tick; // same block: the new tick takes over from here, cumulative unchanged
            return;
        }
        int56 cum = last.tickCumulative + int56(last.tick) * int56(uint56(now_ - last.timestamp));
        uint16 next = (i + 1) % CARDINALITY;
        _observations[id][next] = Observation(now_, tick, cum);
        observationIndex[id] = next;
        if (count < CARDINALITY) observationCount[id] = count + 1;
    }

    /// @dev tick × seconds accumulated up to `t`, from the newest observation at or before `t`.
    function _cumulativeAt(PoolId id, uint32 t) internal view returns (int56) {
        uint16 count = observationCount[id];
        uint16 i = observationIndex[id];
        for (uint16 k; k < count; ++k) {
            Observation memory o = _observations[id][(i + CARDINALITY - k) % CARDINALITY];
            if (o.timestamp <= t) return o.tickCumulative + int56(o.tick) * int56(uint56(t - o.timestamp));
        }
        uint16 oldest = count < CARDINALITY ? 0 : (i + 1) % CARDINALITY;
        revert ObservationTooOld(t, _observations[id][oldest].timestamp);
    }

    // ------------------------------------------------------------------ unused hooks

    function beforeInitialize(address, PoolKey calldata, uint160) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }
}
