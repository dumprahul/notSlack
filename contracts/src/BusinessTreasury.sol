// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IUniswapV4Adapter} from "./interfaces/IUniswapV4Adapter.sol";

interface IAssetRegistry {
    function isSupportedAsset(address asset) external view returns (bool);
    /// @notice The one v4 hook (TreasuryGuardHook) whose pools vaults may allow, or address(0).
    function approvedHook() external view returns (address);
}

/// @title BusinessTreasury
/// @notice One vault per business. Holds USDC, OpenUSD and native ETH (address(0)).
///         GOLDEN RULE: every state-changing function is `onlyGov` — the business's Bloxchain
///         account (0xGov) is the only caller that can move money or change rules.
///         Bloxchain decides WHO/WHEN; this contract enforces per-token MONEY RULES.
/// @dev Deployed as an EIP-1167 clone by BusinessFactory, then `initialize`d once.
contract BusinessTreasury is Initializable, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types

    address public constant ETH = address(0);

    /// @notice Per-token rules. All amounts are in the token's own decimals.
    struct TokenPolicy {
        bool enabled;
        uint128 fastCap; // pay() max per payment; above this → payLarge()
        uint128 dailyLimit; // shared daily budget for ALL payments of this token
        uint128 agentCap; // agentPay() max per payment
        uint128 agentDailyLimit;
        uint128 autoCap; // agentAutoPay() max per payment
        uint128 autoDailyLimit;
        uint128 swapCap; // swap() max input per swap
        uint128 dailySwapLimit;
        uint128 agentSwapCap; // agentSwap() max input per swap
        uint128 agentDailySwapLimit;
    }

    struct TokenInit {
        address token;
        TokenPolicy policy;
    }

    struct AutoPayInit {
        address supplier;
        address token;
        uint256 monthlyCap;
    }

    struct PoolInit {
        PoolKey key;
        bool staff;
        bool agent;
    }

    /// @notice Everything a vault needs on day one. Passed through 0xGov → factory → initialize.
    struct InitConfig {
        address adapter;
        uint16 maxSlippageBps;
        uint8 maxAgentSwapsPerDay;
        bool autoPayEnabled;
        TokenInit[] tokens;
        address[] suppliers;
        AutoPayInit[] autoPay;
        PoolInit[] pools;
    }

    /// @notice Budget buckets for `spent[kind][token][day]`.
    uint8 public constant KIND_PAY = 0; // shared by every payment
    uint8 public constant KIND_AGENT = 1;
    uint8 public constant KIND_AUTO = 2;
    uint8 public constant KIND_SWAP = 3;
    uint8 public constant KIND_AGENT_SWAP = 4;

    uint16 public constant MAX_SLIPPAGE_LIMIT_BPS = 1_000; // never allow > 10%

    // ------------------------------------------------------------------ storage

    address public governance; // 0xGov, set once
    address public factory;
    bool public paused;
    bool public autoPayEnabled;
    uint16 public maxSlippageBps;
    uint8 public maxAgentSwapsPerDay;
    IUniswapV4Adapter public adapter;

    mapping(address token => TokenPolicy) internal _tokenPolicy;
    mapping(address who => bool) public isSupplier;
    mapping(address supplier => mapping(address token => uint256)) public autoPayMonthlyCap;
    mapping(PoolId => bool) public allowedPool; // staff swaps
    mapping(PoolId => bool) public agentPool; // agent swaps
    mapping(bytes32 requestId => bool) public usedRequest;
    mapping(bytes32 invoiceRef => bool) public invoicePaid;
    mapping(uint8 kind => mapping(address token => mapping(uint256 day => uint256))) public spent;
    mapping(address supplier => mapping(address token => mapping(uint256 month => uint256))) public autoPaidInMonth;
    mapping(uint256 day => uint256) public agentSwapCount;

    // ------------------------------------------------------------------ events

    event Initialized(address indexed governance, address indexed factory, address adapter);
    event Paid(
        bytes32 indexed requestId,
        bytes32 indexed invoiceRef,
        address indexed token,
        address to,
        uint256 amount,
        uint8 kind
    );
    event Swapped(
        bytes32 indexed requestId,
        PoolId indexed poolId,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        bool byAgent
    );
    event Deposited(address indexed from, uint256 amount);
    event TokenPolicySet(address indexed token, TokenPolicy policy);
    event RecipientSet(address indexed who, bool ok);
    event AutoPaySet(bool enabled, address indexed supplier, address indexed token, uint256 monthlyCap);
    event PoolSet(PoolId indexed poolId, bool staff, bool agent);
    event AdapterSet(address adapter);
    event SwapParamsSet(uint16 maxSlippageBps, uint8 maxAgentSwapsPerDay);
    event Paused();
    event Unpaused();

    // ------------------------------------------------------------------ errors

    error OnlyGov();
    error IsPaused();
    error RequestUsed(bytes32 requestId);
    error Expired(uint64 deadline);
    error TokenDisabled(address token);
    error AboveFastCap(); // use payLarge
    error AtOrBelowFastCap(); // use pay
    error AboveAgentCap();
    error AboveAutoCap();
    error AutoPayDisabled();
    error InvoiceAlreadyPaid(bytes32 invoiceRef);
    error SupplierMonthlyCap();
    error NotSupplier(address to);
    error DailyLimit(uint8 kind, address token);
    error PoolNotAllowed();
    error AboveSwapCap();
    error AboveAgentSwapCap();
    error TooManyAgentSwaps();
    error EthSendFailed();
    error BadSwapOutput();
    error BadConfig();
    error UnsupportedAsset(address token);

    // ------------------------------------------------------------------ modifiers

    modifier onlyGov() {
        if (msg.sender != governance) revert OnlyGov();
        _;
    }

    modifier live() {
        if (paused) revert IsPaused();
        _;
    }

    /// @dev Each requestId executes once and only before its deadline.
    modifier fresh(bytes32 requestId, uint64 deadline) {
        if (usedRequest[requestId]) revert RequestUsed(requestId);
        if (block.timestamp > deadline) revert Expired(deadline);
        usedRequest[requestId] = true;
        _;
    }

    // ------------------------------------------------------------------ init

    constructor() {
        _disableInitializers();
    }

    /// @notice Called once by the factory in the same tx as the clone is created.
    function initialize(address gov, InitConfig calldata cfg) external initializer {
        if (gov == address(0)) revert BadConfig();
        governance = gov;
        factory = msg.sender;
        _setAdapter(cfg.adapter);
        _setSwapParams(cfg.maxSlippageBps, cfg.maxAgentSwapsPerDay);

        for (uint256 i; i < cfg.tokens.length; ++i) {
            _setTokenPolicy(cfg.tokens[i].token, cfg.tokens[i].policy);
        }
        for (uint256 i; i < cfg.suppliers.length; ++i) {
            _setRecipient(cfg.suppliers[i], true);
        }
        autoPayEnabled = cfg.autoPayEnabled;
        for (uint256 i; i < cfg.autoPay.length; ++i) {
            AutoPayInit calldata a = cfg.autoPay[i];
            autoPayMonthlyCap[a.supplier][a.token] = a.monthlyCap;
            emit AutoPaySet(cfg.autoPayEnabled, a.supplier, a.token, a.monthlyCap);
        }
        for (uint256 i; i < cfg.pools.length; ++i) {
            _setPool(cfg.pools[i].key, cfg.pools[i].staff, cfg.pools[i].agent);
        }
        emit Initialized(gov, msg.sender, cfg.adapter);
    }

    /// @notice Deposits are open to anyone. Nothing leaves without 0xGov.
    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ------------------------------------------------------------------ payments

    /// @notice Small payment (≤ fastCap). Bloxchain: SIGNED path, one-click approver.
    function pay(bytes32 requestId, address token, address to, uint256 amount, bytes32 invoiceRef, uint64 deadline)
        external
        onlyGov
        live
        nonReentrant
        fresh(requestId, deadline)
    {
        if (amount > _p(token).fastCap) revert AboveFastCap();
        _send(requestId, KIND_PAY, token, to, amount, invoiceRef);
    }

    /// @notice Large payment (> fastCap). Bloxchain: DELAY_ONLY (24h veto window).
    function payLarge(
        bytes32 requestId,
        address token,
        address to,
        uint256 amount,
        bytes32 invoiceRef,
        uint64 deadline
    ) external onlyGov live nonReentrant fresh(requestId, deadline) {
        if (amount <= _p(token).fastCap) revert AtOrBelowFastCap();
        _send(requestId, KIND_PAY, token, to, amount, invoiceRef);
    }

    /// @notice Agent-requested payment, approved by a human. Bloxchain: SIGNED path.
    function agentPay(
        bytes32 requestId,
        address token,
        address to,
        uint256 amount,
        bytes32 invoiceRef,
        uint64 deadline
    ) external onlyGov live nonReentrant fresh(requestId, deadline) {
        TokenPolicy memory p = _p(token);
        if (amount > p.agentCap) revert AboveAgentCap();
        _spend(KIND_AGENT, token, amount, p.agentDailyLimit);
        _send(requestId, KIND_AGENT, token, to, amount, invoiceRef);
    }

    /// @notice Tiny agent payment with no human. Bloxchain: ONE_SIG (agent).
    ///         Each invoiceRef pays once; per-supplier monthly cap.
    function agentAutoPay(
        bytes32 requestId,
        address token,
        address to,
        uint256 amount,
        bytes32 invoiceRef,
        uint64 deadline
    ) external onlyGov live nonReentrant fresh(requestId, deadline) {
        TokenPolicy memory p = _p(token);
        if (!autoPayEnabled) revert AutoPayDisabled();
        if (amount > p.autoCap) revert AboveAutoCap();
        if (invoicePaid[invoiceRef]) revert InvoiceAlreadyPaid(invoiceRef);
        invoicePaid[invoiceRef] = true;

        uint256 m = block.timestamp / 30 days;
        uint256 newMonthTotal = autoPaidInMonth[to][token][m] + amount;
        if (newMonthTotal > autoPayMonthlyCap[to][token]) revert SupplierMonthlyCap();
        autoPaidInMonth[to][token][m] = newMonthTotal;

        _spend(KIND_AUTO, token, amount, p.autoDailyLimit);
        _send(requestId, KIND_AUTO, token, to, amount, invoiceRef);
    }

    /// @dev Effects first (shared daily budget), then the transfer.
    function _send(bytes32 requestId, uint8 kind, address token, address to, uint256 amount, bytes32 invoiceRef)
        internal
    {
        if (!isSupplier[to]) revert NotSupplier(to);
        _spend(KIND_PAY, token, amount, _tokenPolicy[token].dailyLimit);
        if (token == ETH) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert EthSendFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
        emit Paid(requestId, invoiceRef, token, to, amount, kind);
    }

    // ------------------------------------------------------------------ swaps

    /// @notice Staff swap. Bloxchain: SIGNED path.
    function swap(bytes32 requestId, PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint64 deadline)
        external
        onlyGov
        live
        nonReentrant
        fresh(requestId, deadline)
        returns (uint256 amountOut)
    {
        PoolId id = key.toId();
        if (!allowedPool[id]) revert PoolNotAllowed();
        address tIn = _tokenIn(key, zeroForOne);
        TokenPolicy memory p = _p(tIn);
        _p(_tokenOut(key, zeroForOne)); // output token must be enabled too
        if (amountIn > p.swapCap) revert AboveSwapCap();
        _spend(KIND_SWAP, tIn, amountIn, p.dailySwapLimit);
        amountOut = _swap(requestId, key, zeroForOne, tIn, amountIn, false);
    }

    /// @notice Tiny agent swap with no human. Bloxchain: ONE_SIG (agent). Output stays in the vault.
    function agentSwap(bytes32 requestId, PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint64 deadline)
        external
        onlyGov
        live
        nonReentrant
        fresh(requestId, deadline)
        returns (uint256 amountOut)
    {
        PoolId id = key.toId();
        if (!agentPool[id]) revert PoolNotAllowed();
        uint256 d = block.timestamp / 1 days;
        if (agentSwapCount[d] >= maxAgentSwapsPerDay) revert TooManyAgentSwaps();
        agentSwapCount[d] += 1;
        address tIn = _tokenIn(key, zeroForOne);
        TokenPolicy memory p = _p(tIn);
        _p(_tokenOut(key, zeroForOne));
        if (amountIn > p.agentSwapCap) revert AboveAgentSwapCap();
        _spend(KIND_AGENT_SWAP, tIn, amountIn, p.agentDailySwapLimit);
        amountOut = _swap(requestId, key, zeroForOne, tIn, amountIn, true);
    }

    function _swap(bytes32 requestId, PoolKey calldata key, bool zeroForOne, address tIn, uint256 amountIn, bool byAgent)
        internal
        returns (uint256 amountOut)
    {
        address tOut = _tokenOut(key, zeroForOne);
        uint256 before = _balance(tOut);
        if (tIn == ETH) {
            amountOut = adapter.swapExactIn{value: amountIn}(key, zeroForOne, amountIn, maxSlippageBps, byAgent);
        } else {
            IERC20(tIn).forceApprove(address(adapter), amountIn);
            amountOut = adapter.swapExactIn(key, zeroForOne, amountIn, maxSlippageBps, byAgent);
            IERC20(tIn).forceApprove(address(adapter), 0);
        }
        // Output must really have come back to the vault.
        if (_balance(tOut) - before < amountOut || amountOut == 0) revert BadSwapOutput();
        emit Swapped(requestId, key.toId(), tIn, tOut, amountIn, amountOut, byAgent);
    }

    // ------------------------------------------------------------------ governed config (DELAY_ONLY)

    function setTokenPolicy(address token, TokenPolicy calldata p) external onlyGov {
        _setTokenPolicy(token, p);
    }

    function setRecipient(address who, bool ok) external onlyGov {
        _setRecipient(who, ok);
    }

    function setAutoPay(bool enabled, address supplier, address token, uint256 monthlyCap) external onlyGov {
        autoPayEnabled = enabled;
        autoPayMonthlyCap[supplier][token] = monthlyCap;
        emit AutoPaySet(enabled, supplier, token, monthlyCap);
    }

    function setPool(PoolKey calldata key, bool staff, bool agent) external onlyGov {
        _setPool(key, staff, agent);
    }

    function setAdapter(address newAdapter) external onlyGov {
        _setAdapter(newAdapter);
    }

    function setSwapParams(uint16 slippageBps, uint8 agentSwapsPerDay) external onlyGov {
        _setSwapParams(slippageBps, agentSwapsPerDay);
    }

    // ------------------------------------------------------------------ emergency (still only through 0xGov)

    /// @notice GUARDIAN, one signature in Bloxchain.
    function pause() external onlyGov {
        paused = true;
        emit Paused();
    }

    /// @notice Owner, DELAY_ONLY (24h) in Bloxchain.
    function unpause() external onlyGov {
        paused = false;
        emit Unpaused();
    }

    // ------------------------------------------------------------------ views

    function tokenPolicy(address token) external view returns (TokenPolicy memory) {
        return _tokenPolicy[token];
    }

    function balanceOf(address token) external view returns (uint256) {
        return _balance(token);
    }

    /// @notice Budget left today for a bucket, given its limit in the current policy.
    function spentToday(uint8 kind, address token) external view returns (uint256) {
        return spent[kind][token][block.timestamp / 1 days];
    }

    // ------------------------------------------------------------------ internals

    function _p(address token) internal view returns (TokenPolicy memory p) {
        p = _tokenPolicy[token];
        if (!p.enabled) revert TokenDisabled(token);
    }

    function _spend(uint8 kind, address token, uint256 amount, uint256 limit) internal {
        uint256 d = block.timestamp / 1 days;
        uint256 total = spent[kind][token][d] + amount;
        if (total > limit) revert DailyLimit(kind, token);
        spent[kind][token][d] = total;
    }

    function _balance(address token) internal view returns (uint256) {
        return token == ETH ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _tokenIn(PoolKey calldata key, bool zeroForOne) internal pure returns (address) {
        return Currency.unwrap(zeroForOne ? key.currency0 : key.currency1);
    }

    function _tokenOut(PoolKey calldata key, bool zeroForOne) internal pure returns (address) {
        return Currency.unwrap(zeroForOne ? key.currency1 : key.currency0);
    }

    /// @dev Only assets on the factory's fixed list (USDC, OpenUSD, ETH) can ever get a policy.
    function _setTokenPolicy(address token, TokenPolicy calldata p) internal {
        if (!IAssetRegistry(factory).isSupportedAsset(token)) revert UnsupportedAsset(token);
        _tokenPolicy[token] = p;
        emit TokenPolicySet(token, p);
    }

    function _setRecipient(address who, bool ok) internal {
        if (who == address(0)) revert BadConfig();
        isSupplier[who] = ok;
        emit RecipientSet(who, ok);
    }

    function _setPool(PoolKey calldata key, bool staff, bool agent) internal {
        // No-hook pools, or pools guarded by the factory's approved TreasuryGuardHook. Nothing else.
        address hook = address(key.hooks);
        if (hook != address(0) && hook != IAssetRegistry(factory).approvedHook()) revert BadConfig();
        PoolId id = key.toId();
        allowedPool[id] = staff;
        agentPool[id] = agent;
        emit PoolSet(id, staff, agent);
    }

    function _setAdapter(address a) internal {
        adapter = IUniswapV4Adapter(a);
        emit AdapterSet(a);
    }

    function _setSwapParams(uint16 slippageBps, uint8 agentSwapsPerDay) internal {
        if (slippageBps > MAX_SLIPPAGE_LIMIT_BPS) revert BadConfig();
        maxSlippageBps = slippageBps;
        maxAgentSwapsPerDay = agentSwapsPerDay;
        emit SwapParamsSet(slippageBps, agentSwapsPerDay);
    }
}
