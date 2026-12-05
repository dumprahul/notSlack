// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolSwapTest} from "v4-core/test/PoolSwapTest.sol";

import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {UniswapV4Adapter} from "../src/UniswapV4Adapter.sol";
import {TreasuryGuardHook} from "../src/TreasuryGuardHook.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {DeployCore} from "../script/DeployCore.sol";
import {SeedCore} from "../script/SeedCore.sol";
import {MockFeed} from "./mocks/MockFeed.sol";

/// @dev The real deploy path (DeployCore: mined hook address, factory.approvedHook, adapter, seeder, wire) against
///      a real v4 PoolManager: 0xGov → vault → adapter → PoolManager → TreasuryGuardHook → back to the vault.
contract TreasuryGuardHookTest is Test, DeployCore, SeedCore {
    address constant ETH = address(0);

    PoolManager manager;
    MockFeed ethFeed;
    OpenUSD usdc;
    Deployment d;
    TreasuryGuardHook hook;
    BusinessTreasury vault;
    PoolKey ethUsdc;
    PoolKey ethOusd;
    PoolKey usdcOusd;

    address gov = makeAddr("0xGov");
    address acme = makeAddr("Acme");
    uint256 n;

    function setUp() public {
        vm.warp(1_750_000_000);
        manager = new PoolManager(address(this));
        ethFeed = new MockFeed(8, 3000e8);
        usdc = new OpenUSD();

        d = _deployAll(
            Params({
                usdc: address(usdc),
                poolManager: address(manager),
                ethUsdFeed: address(ethFeed),
                ethMaxStaleness: 6 hours,
                stableMaxStaleness: 365 days,
                oracleOwner: address(this)
            }),
            _defaultGuard(address(this), false)
        );
        hook = d.guardHook;

        ethUsdc = _key(ETH, address(usdc), 500, 15);
        ethOusd = _key(ETH, address(d.openUSD), 500, 10);
        usdcOusd = _key(address(usdc), address(d.openUSD), 100, 1);

        // Liquidity through the same seeding code as the scripts.
        vm.deal(address(this), 1_000 ether);
        usdc.mint(address(this), 10_000_000e6);
        d.openUSD.mint(100_000_000e6);
        usdc.approve(address(d.seeder), type(uint256).max);
        d.openUSD.approve(address(d.seeder), type(uint256).max);
        SeedAmounts memory a = _defaultAmounts();
        a.ethUsdcEth = 100 ether;
        a.ethUsdcUsdc = 300_000e6;
        a.ethOusdEth = 20 ether;
        a.stableUsdc = 1_000_000e6;
        _seedAll(d.seeder, address(usdc), address(d.openUSD), ethUsdc, ethOusd, usdcOusd, a);

        BusinessTreasury.InitConfig memory cfg;
        cfg.adapter = address(d.adapter);
        cfg.maxSlippageBps = 50;
        cfg.maxAgentSwapsPerDay = 10;
        cfg.tokens = new BusinessTreasury.TokenInit[](3);
        cfg.tokens[0] = BusinessTreasury.TokenInit(address(usdc), _policy(5_000e6));
        cfg.tokens[1] = BusinessTreasury.TokenInit(address(d.openUSD), _policy(5_000e6));
        cfg.tokens[2] = BusinessTreasury.TokenInit(ETH, _policy(1 ether));
        cfg.suppliers = new address[](1);
        cfg.suppliers[0] = acme;
        cfg.pools = new BusinessTreasury.PoolInit[](3);
        cfg.pools[0] = BusinessTreasury.PoolInit(ethUsdc, true, true);
        cfg.pools[1] = BusinessTreasury.PoolInit(ethOusd, true, true);
        cfg.pools[2] = BusinessTreasury.PoolInit(usdcOusd, true, true);
        vm.prank(gov);
        vault = BusinessTreasury(payable(d.factory.createBusiness(keccak256("nimbus"), cfg)));

        usdc.mint(address(vault), 50_000e6);
        vm.deal(address(vault), 10 ether);
    }

    receive() external payable {}

    // ------------------------------------------------------------ helpers

    function _key(address a, address b, uint24 fee, int24 spacing) internal view returns (PoolKey memory) {
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        return PoolKey(Currency.wrap(c0), Currency.wrap(c1), fee, spacing, IHooks(address(hook)));
    }

    function _policy(uint128 cap) internal pure returns (BusinessTreasury.TokenPolicy memory p) {
        p.enabled = true;
        p.fastCap = cap;
        p.dailyLimit = cap * 10;
        p.swapCap = cap;
        p.dailySwapLimit = cap * 10;
        p.agentSwapCap = cap / 5;
        p.agentDailySwapLimit = cap;
    }

    function _id() internal returns (bytes32) {
        return keccak256(abi.encode(++n));
    }

    function _dl() internal view returns (uint64) {
        return uint64(block.timestamp + 10 minutes);
    }

    function _staffSwapEth(uint256 amount) internal returns (uint256) {
        vm.prank(gov);
        return vault.swap(_id(), ethUsdc, true, amount, _dl());
    }

    function _warp(uint256 secs) internal {
        vm.warp(block.timestamp + secs);
        ethFeed.set(ethFeed.answer(), block.timestamp); // keep Chainlink fresh
    }

    // ------------------------------------------------------------ deploy + wiring

    function test_hookAddressCarriesExactPermissions() public view {
        uint160 bits = uint160(address(hook)) & Hooks.ALL_HOOK_MASK;
        assertEq(bits, Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG);
        assertEq(d.factory.approvedHook(), address(hook));
        assertEq(hook.adapter(), address(d.adapter));
        assertEq(hook.rebalancer(), address(d.seeder));
        assertEq(hook.maxDeviationBps(), 150);
    }

    function test_wireOnceOnlyByDeployer() public {
        vm.prank(makeAddr("mallory"));
        vm.expectRevert(TreasuryGuardHook.NotDeployer.selector);
        hook.wire(address(1), address(0));

        vm.expectRevert(TreasuryGuardHook.AlreadyWired.selector);
        hook.wire(address(1), address(0));
    }

    function test_initializeRecordsFirstObservation() public view {
        PoolId id = ethUsdc.toId();
        assertEq(hook.observationCount(id), 1);
        TreasuryGuardHook.Observation memory o = hook.observation(ethUsdc, 0);
        assertEq(o.timestamp, uint32(block.timestamp));
        assertEq(o.tickCumulative, 0);
    }

    // ------------------------------------------------------------ guarded swaps

    function test_staffSwapThroughGuardedPool() public {
        uint256 before = usdc.balanceOf(address(vault));
        vm.expectEmit(true, true, false, false, address(hook));
        emit TreasuryGuardHook.GuardedSwap(address(vault), ethUsdc.toId(), false, 0, 0, 0);
        uint256 out = _staffSwapEth(0.1 ether);
        assertGt(out, 0);
        assertEq(usdc.balanceOf(address(vault)) - before, out);
        assertApproxEqRel(out, 300e6, 0.01e18); // ≈ $300 at 3000
    }

    function test_agentSwapThroughGuardedPool() public {
        vm.prank(gov);
        uint256 out = vault.agentSwap(_id(), ethUsdc, true, 0.05 ether, _dl());
        assertGt(out, 0);
        assertEq(hook.lastAgentSwapAt(address(vault)), block.timestamp);
    }

    function test_stableSwapThroughGuardedPool() public {
        bool usdcIs0 = address(usdc) < address(d.openUSD);
        vm.prank(gov);
        uint256 out = vault.swap(_id(), usdcOusd, usdcIs0, 1_000e6, _dl());
        assertApproxEqRel(out, 1_000e6, 0.005e18);
    }

    function test_agentCooldownPerVault() public {
        vm.prank(gov);
        vault.agentSwap(_id(), ethUsdc, true, 0.05 ether, _dl());

        bytes32 second = _id();
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(TreasuryGuardHook.AgentCooldown.selector, block.timestamp + 60));
        vault.agentSwap(second, ethUsdc, true, 0.05 ether, _dl());

        // Staff swaps are not rate-limited by the hook.
        _staffSwapEth(0.05 ether);

        _warp(60);
        vm.prank(gov);
        vault.agentSwap(_id(), ethUsdc, true, 0.05 ether, _dl());
    }

    function test_priceDeviationRefusedBeforeTrading_thenRebalanced() public {
        ethFeed.set(3150e8, block.timestamp); // Chainlink +5%: pool is now ~4.8% below the oracle

        bytes32 id = _id();
        vm.prank(gov);
        vm.expectPartialRevert(TreasuryGuardHook.PriceDeviation.selector); // unwrapped by the adapter
        vault.swap(id, ethUsdc, true, 0.1 ether, _dl());
        assertFalse(vault.usedRequest(id)); // whole call reverted, request id still free

        // Only the wired rebalancer may trade in a deviated pool; it pushes the price back to the oracle.
        d.seeder.rebalance(ethUsdc, 200_000e6);
        assertLt(_abs(hook.deviationBps(ethUsdc)), 2);

        uint256 out = _staffSwapEth(0.1 ether);
        assertApproxEqRel(out, 315e6, 0.01e18);
    }

    function test_outsideSwappersRefused() public {
        PoolSwapTest router = new PoolSwapTest(manager);
        vm.expectRevert(); // WrappedError(hook, beforeSwap, SwapperNotAllowed(router))
        router.swap{value: 0.1 ether}(
            ethUsdc,
            IPoolManager.SwapParams(true, -0.1 ether, TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false),
            ""
        );
    }

    function test_swapTooLargeRefused() public {
        // $250k ceiling: 100 ETH ≈ $300k. Called as the PoolManager would, with the adapter as sender.
        vm.prank(address(manager));
        vm.expectRevert(abi.encodeWithSelector(TreasuryGuardHook.SwapTooLarge.selector, 300_000e18, 250_000e18));
        hook.beforeSwap(
            address(d.adapter),
            ethUsdc,
            IPoolManager.SwapParams(true, -100 ether, TickMath.MIN_SQRT_PRICE + 1),
            abi.encode(address(vault), false)
        );
    }

    function test_exactOutputAndBadHookDataRefused() public {
        IPoolManager.SwapParams memory exactOut = IPoolManager.SwapParams(true, 1 ether, TickMath.MIN_SQRT_PRICE + 1);
        vm.prank(address(manager));
        vm.expectRevert(TreasuryGuardHook.ExactOutputNotAllowed.selector);
        hook.beforeSwap(address(d.adapter), ethUsdc, exactOut, abi.encode(address(vault), false));

        IPoolManager.SwapParams memory exactIn = IPoolManager.SwapParams(true, -1 ether, TickMath.MIN_SQRT_PRICE + 1);
        vm.prank(address(manager));
        vm.expectRevert(TreasuryGuardHook.BadHookData.selector);
        hook.beforeSwap(address(d.adapter), ethUsdc, exactIn, "");
    }

    function test_onlyPoolManagerCallsHook() public {
        IPoolManager.SwapParams memory p = IPoolManager.SwapParams(true, -1 ether, TickMath.MIN_SQRT_PRICE + 1);
        vm.expectRevert(TreasuryGuardHook.NotPoolManager.selector);
        hook.beforeSwap(address(d.adapter), ethUsdc, p, abi.encode(address(vault), false));
        vm.expectRevert(TreasuryGuardHook.NotPoolManager.selector);
        hook.afterInitialize(address(this), ethUsdc, 0, 0);
    }

    // ------------------------------------------------------------ vault + adapter wiring

    function test_vaultAcceptsOnlyApprovedHook() public {
        PoolKey memory other = ethUsdc;
        other.hooks = IHooks(address(0x10C0)); // right flag bits, wrong hook
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.BadConfig.selector);
        vault.setPool(other, true, true);

        PoolKey memory plain = ethUsdc;
        plain.hooks = IHooks(address(0));
        vm.prank(gov);
        vault.setPool(plain, true, false); // plain pools are still allowed
        assertTrue(vault.allowedPool(plain.toId()));
    }

    function test_adapterRefusesUnapprovedHook() public {
        PoolKey memory other = ethUsdc;
        other.hooks = IHooks(address(0xBEEF));
        vm.deal(address(vault), 1 ether);
        vm.prank(address(vault));
        vm.expectRevert(UniswapV4Adapter.HooksNotAllowed.selector);
        d.adapter.swapExactIn{value: 0.1 ether}(other, true, 0.1 ether, 50, false);
    }

    // ------------------------------------------------------------ TWAP

    function test_twapAveragesTicksOverTime() public {
        (, int24 t0,,) = _slot0(ethUsdc);
        _warp(100);
        _staffSwapEth(0.5 ether); // moves the price down
        (, int24 t1,,) = _slot0(ethUsdc);
        assertLt(t1, t0);
        _warp(100);

        assertEq(hook.observationCount(ethUsdc.toId()), 2);
        assertEq(hook.consult(ethUsdc, 0), t1);
        assertEq(hook.consult(ethUsdc, 100), t1); // only t1 in the last 100s
        int24 mean = hook.consult(ethUsdc, 200); // 100s at t0 + 100s at t1
        int256 expected = (int256(t0) * 100 + int256(t1) * 100) / 200;
        if ((int256(t0) + int256(t1)) < 0 && (int256(t0) + int256(t1)) % 2 != 0) expected--;
        assertEq(mean, expected);
    }

    function test_twapRefusesWindowOlderThanHistory() public {
        _warp(50);
        vm.expectRevert();
        hook.consult(ethUsdc, 1_000);
    }

    function test_sameBlockSwapsShareOneObservation() public {
        _warp(10);
        _staffSwapEth(0.05 ether);
        _staffSwapEth(0.05 ether);
        assertEq(hook.observationCount(ethUsdc.toId()), 2);
        (, int24 tick,,) = _slot0(ethUsdc);
        assertEq(hook.observation(ethUsdc, hook.observationIndex(ethUsdc.toId())).tick, tick);
    }

    // ------------------------------------------------------------ utils

    function _slot0(PoolKey memory key) internal view returns (uint160, int24, uint24, uint24) {
        return StateView.getSlot0(manager, key.toId());
    }

    function _abs(int256 x) internal pure returns (int256) {
        return x < 0 ? -x : x;
    }
}

import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";

library StateView {
    function getSlot0(IPoolManager m, PoolId id) internal view returns (uint160, int24, uint24, uint24) {
        return StateLibrary.getSlot0(m, id);
    }
}
