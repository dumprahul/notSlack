// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolModifyLiquidityTest} from "v4-core/test/PoolModifyLiquidityTest.sol";

import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {BusinessFactory} from "../src/BusinessFactory.sol";
import {UniswapV4Adapter, IVaultRegistry} from "../src/UniswapV4Adapter.sol";
import {OracleRouter} from "../src/oracle/OracleRouter.sol";
import {StableOracle} from "../src/oracle/StableOracle.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {MockFeed} from "./mocks/MockFeed.sol";

/// @dev Full stack against a real v4 PoolManager: 0xGov → vault → adapter → PoolManager → back to vault.
contract UniswapV4AdapterTest is Test {
    address constant ETH = address(0);

    PoolManager manager;
    PoolModifyLiquidityTest lp;
    OpenUSD usdc;
    OpenUSD ousd;
    OracleRouter router;
    MockFeed ethFeed;
    UniswapV4Adapter adapter;
    BusinessFactory factory;
    BusinessTreasury vault;

    address gov = makeAddr("0xGov");
    address acme = makeAddr("Acme");

    PoolKey ethUsdc;
    PoolKey usdcOusd;
    uint256 n;

    function setUp() public {
        vm.warp(1_750_000_000);
        manager = new PoolManager(address(this));
        lp = new PoolModifyLiquidityTest(manager);
        usdc = new OpenUSD();
        ousd = new OpenUSD();

        StableOracle stable = new StableOracle();
        ethFeed = new MockFeed(8, 3000e8);
        router = new OracleRouter(address(this));
        router.setFeed(ETH, ethFeed, 18, 1 hours);
        router.setFeed(address(usdc), stable, 6, 1 hours);
        router.setFeed(address(ousd), stable, 6, 1 hours);

        address[] memory assets = new address[](3);
        assets[0] = address(usdc);
        assets[1] = address(ousd);
        assets[2] = ETH;
        factory = new BusinessFactory(address(new BusinessTreasury()), assets, address(0));
        adapter = new UniswapV4Adapter(manager, router, IVaultRegistry(address(factory)));

        ethUsdc = PoolKey(Currency.wrap(ETH), Currency.wrap(address(usdc)), 500, 10, IHooks(address(0)));
        (address s0, address s1) = address(usdc) < address(ousd) ? (address(usdc), address(ousd)) : (address(ousd), address(usdc));
        usdcOusd = PoolKey(Currency.wrap(s0), Currency.wrap(s1), 100, 1, IHooks(address(0)));

        // Seed pools at oracle price.
        _seed(ethUsdc, _sqrtPriceX96(3000e6, 1e18), 1e17, 100_000 ether);
        _seed(usdcOusd, uint160(1 << 96), 1e12, 0);

        // Create the vault through "0xGov".
        BusinessTreasury.InitConfig memory cfg;
        cfg.adapter = address(adapter);
        cfg.maxSlippageBps = 50;
        cfg.maxAgentSwapsPerDay = 10;
        cfg.tokens = new BusinessTreasury.TokenInit[](3);
        cfg.tokens[0] = BusinessTreasury.TokenInit(address(usdc), _policy(1_000e6));
        cfg.tokens[1] = BusinessTreasury.TokenInit(address(ousd), _policy(1_000e6));
        cfg.tokens[2] = BusinessTreasury.TokenInit(ETH, _policy(0.4 ether));
        cfg.suppliers = new address[](1);
        cfg.suppliers[0] = acme;
        cfg.pools = new BusinessTreasury.PoolInit[](2);
        cfg.pools[0] = BusinessTreasury.PoolInit(ethUsdc, true, true);
        cfg.pools[1] = BusinessTreasury.PoolInit(usdcOusd, true, true);
        vm.prank(gov);
        vault = BusinessTreasury(payable(factory.createBusiness(keccak256("nimbus"), cfg)));

        usdc.mint(address(vault), 50_000e6);
        ousd.mint(address(vault), 50_000e6);
        vm.deal(address(vault), 10 ether);
    }

    receive() external payable {}

    // ------------------------------------------------------------ helpers

    function _policy(uint128 swapCap) internal pure returns (BusinessTreasury.TokenPolicy memory p) {
        p.enabled = true;
        p.fastCap = swapCap;
        p.dailyLimit = swapCap * 10;
        p.swapCap = swapCap;
        p.dailySwapLimit = swapCap * 10;
        p.agentSwapCap = swapCap / 5;
        p.agentDailySwapLimit = swapCap;
    }

    /// @dev sqrt(amount1/amount0) in Q64.96, from raw token amounts at the same value.
    function _sqrtPriceX96(uint256 amount1, uint256 amount0) internal pure returns (uint160) {
        return uint160(Math.sqrt(Math.mulDiv(amount1, 1 << 192, amount0)));
    }

    function _seed(PoolKey memory key, uint160 sqrtPrice, int256 liquidity, uint256 ethValue) internal {
        manager.initialize(key, sqrtPrice);
        int24 spacing = key.tickSpacing;
        int24 tick = TickMath.getTickAtSqrtPrice(sqrtPrice);
        int24 lower = ((tick - 20_000) / spacing) * spacing;
        int24 upper = ((tick + 20_000) / spacing) * spacing;
        usdc.mint(address(this), 100_000_000e6);
        ousd.mint(address(this), 100_000_000e6);
        usdc.approve(address(lp), type(uint256).max);
        ousd.approve(address(lp), type(uint256).max);
        vm.deal(address(this), address(this).balance + ethValue);
        lp.modifyLiquidity{value: ethValue}(key, IPoolManager.ModifyLiquidityParams(lower, upper, liquidity, 0), "");
    }

    function _id() internal returns (bytes32) {
        return keccak256(abi.encode(++n));
    }

    function _dl() internal view returns (uint64) {
        return uint64(block.timestamp + 10 minutes);
    }

    // ------------------------------------------------------------ tests

    function test_ethToUsdc() public {
        uint256 usdcBefore = usdc.balanceOf(address(vault));
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethUsdc, true, 0.1 ether, _dl());
        // ~300 USDC minus 0.05% fee and tiny impact; must clear the 0.5% oracle floor
        assertGe(out, 298.5e6);
        assertLe(out, 300e6);
        assertEq(usdc.balanceOf(address(vault)) - usdcBefore, out);
        assertEq(address(adapter).balance, 0);
        assertEq(usdc.balanceOf(address(adapter)), 0);
    }

    function test_usdcToEth() public {
        uint256 ethBefore = address(vault).balance;
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethUsdc, false, 300e6, _dl());
        assertGe(out, 0.0995 ether);
        assertEq(address(vault).balance - ethBefore, out);
        assertEq(usdc.allowance(address(vault), address(adapter)), 0);
    }

    function test_stableSwap() public {
        bool z = Currency.unwrap(usdcOusd.currency0) == address(usdc);
        vm.prank(gov);
        uint256 out = vault.swap(_id(), usdcOusd, z, 1_000e6, _dl());
        assertGe(out, 995e6);
    }

    function test_agentSwapThroughRealPool() public {
        vm.prank(gov);
        uint256 out = vault.agentSwap(_id(), ethUsdc, true, 0.05 ether, _dl());
        assertGt(out, 0);
    }

    function test_oracleFloorBlocksBadPrice() public {
        ethFeed.set(4000e8, block.timestamp); // oracle says ETH = $4,000, pool still at $3,000
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectPartialRevert(UniswapV4Adapter.BelowOracleFloor.selector);
        vault.swap(id, ethUsdc, true, 0.1 ether, dl);
    }

    function test_staleOracleBlocksSwap() public {
        ethFeed.set(3000e8, block.timestamp - 2 hours);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectPartialRevert(OracleRouter.StalePrice.selector);
        vault.swap(id, ethUsdc, true, 0.1 ether, dl);
    }

    function test_onlyVaultCanCall() public {
        vm.deal(address(this), 1 ether);
        vm.expectRevert(UniswapV4Adapter.NotVault.selector);
        adapter.swapExactIn{value: 0.1 ether}(ethUsdc, true, 0.1 ether, 50, false);
    }

    /// @dev This factory approves no hook, so any hook pool is refused.
    function test_rejectsHookPool() public {
        PoolKey memory k = ethUsdc;
        k.hooks = IHooks(address(0xBEEF));
        vm.deal(address(vault), 1 ether);
        vm.prank(address(vault));
        vm.expectRevert(UniswapV4Adapter.HooksNotAllowed.selector);
        adapter.swapExactIn{value: 0.1 ether}(k, true, 0.1 ether, 50, false);
    }

    function test_rejectsExcessiveSlippage() public {
        vm.prank(address(vault));
        vm.expectRevert(UniswapV4Adapter.SlippageTooHigh.selector);
        adapter.swapExactIn(ethUsdc, false, 1e6, 1_001, false);
    }

    function test_onlyPoolManagerCallback() public {
        vm.expectRevert(UniswapV4Adapter.NotPoolManager.selector);
        adapter.unlockCallback("");
    }
}
