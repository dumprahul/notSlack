// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {OracleRouter} from "../src/oracle/OracleRouter.sol";
import {StableOracle} from "../src/oracle/StableOracle.sol";
import {MockFeed} from "./mocks/MockFeed.sol";

contract OracleRouterTest is Test {
    address constant ETH = address(0);
    address constant USDC = address(0x1001);
    address constant OUSD = address(0x1002);

    OracleRouter router;
    MockFeed ethFeed;
    StableOracle stable;

    function setUp() public {
        vm.warp(1_700_000_000);
        router = new OracleRouter(address(this));
        ethFeed = new MockFeed(8, 3000e8); // $3,000
        stable = new StableOracle();
        router.setFeed(ETH, ethFeed, 18, 1 hours);
        router.setFeed(USDC, stable, 6, 1 hours);
        router.setFeed(OUSD, stable, 6, 1 hours);
    }

    function test_ethToUsdc() public view {
        assertEq(router.quote(ETH, USDC, 1 ether), 3000e6);
    }

    function test_usdcToEth() public view {
        assertEq(router.quote(USDC, ETH, 3000e6), 1 ether);
    }

    function test_stableToStable() public view {
        assertEq(router.quote(USDC, OUSD, 123_456789), 123_456789);
    }

    function test_revertsWhenStale() public {
        ethFeed.set(3000e8, block.timestamp - 2 hours);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.StalePrice.selector, ETH, block.timestamp - 2 hours));
        router.quote(ETH, USDC, 1 ether);
    }

    function test_revertsOnNonPositive() public {
        ethFeed.set(0, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.BadPrice.selector, ETH));
        router.quote(ETH, USDC, 1 ether);
    }

    function test_revertsWithoutFeed() public {
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.NoFeed.selector, address(0xdead)));
        router.quote(address(0xdead), USDC, 1);
    }

    function test_onlyOwnerSetsFeeds() public {
        vm.prank(makeAddr("mallory"));
        vm.expectRevert();
        router.setFeed(ETH, stable, 18, 1 hours);
    }
}
