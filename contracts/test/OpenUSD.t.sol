// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";

contract OpenUSDTest is Test {
    OpenUSD token;

    function setUp() public {
        token = new OpenUSD();
    }

    function test_metadata() public view {
        assertEq(token.name(), "OpenUSD");
        assertEq(token.symbol(), "OpenUSD");
        assertEq(token.decimals(), 6);
    }

    function testFuzz_anyoneCanMintToAnyone(address minter, address to, uint96 amount) public {
        vm.assume(to != address(0));
        vm.prank(minter);
        token.mint(to, amount);
        assertEq(token.balanceOf(to), amount);
    }

    function test_mintToSelf() public {
        address alice = makeAddr("alice");
        vm.prank(alice);
        token.mint(1_000e6);
        assertEq(token.balanceOf(alice), 1_000e6);
        assertEq(token.totalSupply(), 1_000e6);
    }
}
