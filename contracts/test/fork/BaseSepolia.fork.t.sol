// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {BusinessTreasury} from "../../src/BusinessTreasury.sol";
import {UniswapV4Adapter} from "../../src/UniswapV4Adapter.sol";
import {TreasuryGuardHook} from "../../src/TreasuryGuardHook.sol";
import {PoolSeeder} from "../../src/test-helpers/PoolSeeder.sol";
import {DeployCore} from "../../script/DeployCore.sol";
import {BaseSepolia} from "../../script/Config.sol";
import {SeedCore} from "../../script/SeedCore.sol";

/// @notice Full stack on a live Base Sepolia fork: real Circle USDC, real Chainlink ETH/USD,
///         real Uniswap v4 PoolManager, TreasuryGuardHook pools. Runs the same deploy code as script/Deploy.s.sol.
///
///   RUN_FORK_TESTS=true forge test --match-path "test/fork/*" -vv
///   (uses BASE_SEPOLIA_RPC_URL, or the public https://sepolia.base.org)
contract BaseSepoliaForkTest is Test, DeployCore, SeedCore {
    address constant ETH = address(0);
    IERC20 constant USDC = IERC20(BaseSepolia.USDC);

    Deployment d;
    BusinessTreasury vault;
    PoolKey ethUsdc;
    PoolKey ethOusd;
    PoolKey usdcOusd;

    address gov = makeAddr("0xGov");
    address acme = makeAddr("Acme Design");
    bool skipFork;
    uint256 n;

    function setUp() public {
        if (!vm.envOr("RUN_FORK_TESTS", false)) {
            skipFork = true;
            return;
        }
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC_URL", string("https://sepolia.base.org")));
        require(block.chainid == BaseSepolia.CHAIN_ID, "not Base Sepolia");

        d = _deployAll(
            Params({
                usdc: BaseSepolia.USDC,
                poolManager: BaseSepolia.POOL_MANAGER,
                ethUsdFeed: BaseSepolia.CHAINLINK_ETH_USD,
                ethMaxStaleness: 6 hours,
                stableMaxStaleness: 1 hours,
                oracleOwner: address(this)
            }),
            _defaultGuard(address(this), false)
        );

        // The TreasuryGuardHook pools (fresh pool ids, so they start at the oracle price on any fork block).
        ethUsdc = BaseSepolia.ethUsdc(address(d.guardHook));
        ethOusd = BaseSepolia.ethOusd(address(d.openUSD), address(d.guardHook));
        usdcOusd = BaseSepolia.usdcOusd(address(d.openUSD), address(d.guardHook));

        // Liquidity provider funds: ETH via deal, real USDC borrowed from the PoolManager's balance (fork only).
        vm.deal(address(this), 100 ether);
        _usdc(address(this), 100_000e6);
        d.openUSD.mint(100_000_000e6);
        USDC.approve(address(d.seeder), type(uint256).max);
        d.openUSD.approve(address(d.seeder), type(uint256).max);

        // Same seeding code and faucet-budget defaults as script/SeedPools.s.sol,
        // except the ETH sides get more ETH/USDC so ETH-buying swaps have depth
        // (on the real testnet that depth is limited by faucet ETH/USDC; see build-plan P3).
        SeedAmounts memory a = _defaultAmounts();
        a.ethUsdcEth = 5 ether;
        a.ethUsdcUsdc = 20_000e6;
        a.ethOusdEth = 1 ether;
        _seedAll(d.seeder, address(USDC), address(d.openUSD), ethUsdc, ethOusd, usdcOusd, a);

        // Create the vault "through 0xGov".
        address predicted = d.factory.predictVault(gov);
        vm.prank(gov);
        vault = BusinessTreasury(payable(d.factory.createBusiness(keccak256("nimbus-labs"), _config())));
        assertEq(address(vault), predicted);

        _usdc(address(vault), 10_000e6);
        d.openUSD.mint(address(vault), 10_000e6);
        vm.deal(address(vault), 5 ether);
    }

    modifier fork() {
        if (skipFork) vm.skip(true);
        _;
    }

    receive() external payable {}

    // ------------------------------------------------------------ helpers

    function _usdc(address to, uint256 amount) internal {
        vm.prank(BaseSepolia.POOL_MANAGER);
        USDC.transfer(to, amount);
    }

    function _policy(uint128 unit) internal pure returns (BusinessTreasury.TokenPolicy memory p) {
        // unit = "100 dollars" in token decimals
        p.enabled = true;
        p.fastCap = unit * 5;
        p.dailyLimit = unit * 50;
        p.agentCap = unit * 2;
        p.agentDailyLimit = unit * 10;
        p.autoCap = unit;
        p.autoDailyLimit = unit * 3;
        p.swapCap = unit * 10;
        p.dailySwapLimit = unit * 100;
        p.agentSwapCap = unit * 2;
        p.agentDailySwapLimit = unit * 10;
    }

    function _config() internal view returns (BusinessTreasury.InitConfig memory cfg) {
        cfg.adapter = address(d.adapter);
        cfg.maxSlippageBps = 50;
        cfg.maxAgentSwapsPerDay = 10;
        cfg.tokens = new BusinessTreasury.TokenInit[](3);
        cfg.tokens[0] = BusinessTreasury.TokenInit(address(USDC), _policy(100e6));
        cfg.tokens[1] = BusinessTreasury.TokenInit(address(d.openUSD), _policy(100e6));
        cfg.tokens[2] = BusinessTreasury.TokenInit(ETH, _policy(0.04 ether));
        cfg.suppliers = new address[](1);
        cfg.suppliers[0] = acme;
        cfg.pools = new BusinessTreasury.PoolInit[](3);
        cfg.pools[0] = BusinessTreasury.PoolInit(ethUsdc, true, true);
        cfg.pools[1] = BusinessTreasury.PoolInit(ethOusd, true, true);
        cfg.pools[2] = BusinessTreasury.PoolInit(usdcOusd, true, true);
    }

    function _id() internal returns (bytes32) {
        return keccak256(abi.encode("fork", ++n));
    }

    function _dl() internal view returns (uint64) {
        return uint64(block.timestamp + 10 minutes);
    }

    function _ethPrice() internal view returns (uint256 usd6) {
        return d.oracleRouter.quote(ETH, address(USDC), 1 ether);
    }

    function _mockEthUsd(int256 answer8) internal {
        vm.mockCall(
            BaseSepolia.CHAINLINK_ETH_USD,
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(uint80(1), answer8, block.timestamp, block.timestamp, uint80(1))
        );
    }

    // ------------------------------------------------------------ tests

    function test_fork_poolsSeededAtOraclePrice() public fork {
        assertApproxEqAbs(d.seeder.deviationBps(ethUsdc), 0, 2);
        assertApproxEqAbs(d.seeder.deviationBps(ethOusd), 0, 2);
        assertApproxEqAbs(d.seeder.deviationBps(usdcOusd), 0, 2);
    }

    function test_fork_onlyGovCanTouchVault() public fork {
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.pay(_id(), address(USDC), acme, 1e6, 0, _dl());
    }

    function test_fork_payAllThreeAssets() public fork {
        vm.startPrank(gov);
        vault.pay(_id(), address(USDC), acme, 400e6, 0, _dl());
        vault.pay(_id(), address(d.openUSD), acme, 400e6, 0, _dl());
        vault.pay(_id(), ETH, acme, 0.1 ether, 0, _dl());
        vm.stopPrank();
        assertEq(USDC.balanceOf(acme), 400e6);
        assertEq(d.openUSD.balanceOf(acme), 400e6);
        assertEq(acme.balance, 0.1 ether);
    }

    function test_fork_swapEthToUsdc() public fork {
        uint256 fair = _ethPrice() / 10; // 0.1 ETH
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethUsdc, true, 0.1 ether, _dl());
        assertGe(out, fair * 9_950 / 10_000);
        emit log_named_decimal_uint("0.1 ETH -> USDC", out, 6);
    }

    function test_fork_swapUsdcToEth() public fork {
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethUsdc, false, 100e6, _dl());
        assertGt(out, 0);
        emit log_named_decimal_uint("100 USDC -> ETH", out, 18);
    }

    function test_fork_stableSwapBothWays() public fork {
        bool usdcIs0 = Currency.unwrap(usdcOusd.currency0) == address(USDC);
        vm.startPrank(gov);
        // USDC -> OpenUSD is deep (one-sided OpenUSD depth); OpenUSD -> USDC is limited by the ~20 faucet USDC.
        uint256 a = vault.swap(_id(), usdcOusd, usdcIs0, 1_000e6, _dl());
        uint256 b = vault.swap(_id(), usdcOusd, !usdcIs0, 10e6, _dl());
        vm.stopPrank();
        assertGe(a, 995e6);
        assertGe(b, 9.95e6);
    }

    function test_fork_openUsdToEth() public fork {
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethOusd, false, 20e6, _dl());
        assertGt(out, 0);
    }

    function test_fork_ethToOpenUsdIsDeep() public fork {
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethOusd, true, 0.4 ether, _dl()); // max staff swap
        assertGe(out, (_ethPrice() * 4 / 10) * 9_950 / 10_000);
        emit log_named_decimal_uint("0.4 ETH -> OpenUSD", out, 6);
    }

    function test_fork_agentSwap() public fork {
        bool usdcIs0 = Currency.unwrap(usdcOusd.currency0) == address(USDC);
        vm.prank(gov);
        uint256 out = vault.agentSwap(_id(), usdcOusd, usdcIs0, 150e6, _dl());
        assertGe(out, 149e6);
    }

    function test_fork_guardHookBlocksMispricedPool() public fork {
        // Oracle jumps 10% above the pool price → the hook refuses before any trade (beyond its 1.5% bound).
        _mockEthUsd(int256(_ethPrice() * 110 / 100 * 100));
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectPartialRevert(TreasuryGuardHook.PriceDeviation.selector);
        vault.swap(id, ethUsdc, true, 0.1 ether, dl);
    }

    function test_fork_oracleFloorBlocksSmallerDrift() public fork {
        // Oracle +1% (inside the hook's 1.5% bound) → the hook lets it through, the adapter's 0.5% floor refuses.
        _mockEthUsd(int256(_ethPrice() * 101 / 100 * 100));
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectPartialRevert(UniswapV4Adapter.BelowOracleFloor.selector);
        vault.swap(id, ethUsdc, true, 0.1 ether, dl);
    }

    function test_fork_rebalanceRestoresSwaps() public fork {
        _mockEthUsd(int256(_ethPrice() * 103 / 100 * 100)); // oracle +3%
        assertLt(d.seeder.deviationBps(ethUsdc), -250);

        d.seeder.rebalance(ethUsdc, 5_000e6); // buy ETH with USDC until pool = oracle
        assertApproxEqAbs(d.seeder.deviationBps(ethUsdc), 0, 2);

        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethUsdc, true, 0.1 ether, _dl());
        assertGe(out, (_ethPrice() / 10) * 9_950 / 10_000);
    }

    function test_fork_fourthAssetRejected() public fork {
        address weth = 0x4200000000000000000000000000000000000006; // Base WETH
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.UnsupportedAsset.selector, weth));
        vault.setTokenPolicy(weth, _policy(1));
    }
}
