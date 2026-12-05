// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {TreasuryFixture} from "./utils/TreasuryFixture.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";

contract RejectsEth {
    receive() external payable {
        revert("no");
    }
}

contract BusinessTreasuryTest is TreasuryFixture {
    // ------------------------------------------------------------ init

    function test_initialState() public view {
        assertEq(vault.governance(), gov);
        assertEq(vault.factory(), address(factory));
        assertEq(address(vault.adapter()), address(adapter));
        assertEq(vault.maxSlippageBps(), 50);
        assertEq(vault.maxAgentSwapsPerDay(), 10);
        assertTrue(vault.autoPayEnabled());
        assertTrue(vault.isSupplier(acme));
        assertEq(vault.autoPayMonthlyCap(cloud, address(usdc)), 150e6);
        assertTrue(vault.allowedPool(ethUsdc.toId()));
        assertTrue(vault.agentPool(usdcOusd.toId()));
        assertEq(vault.tokenPolicy(address(usdc)).fastCap, 500e6);
    }

    function test_cannotReinitialize() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        vault.initialize(stranger, _config());
    }

    function test_implementationCannotBeInitialized() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        impl.initialize(stranger, _config());
    }

    function test_anyoneCanDeposit() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(vault).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(vault.balanceOf(ETH), 51 ether);
    }

    // ------------------------------------------------------------ golden rule (unit; fuzzed invariant in VaultInvariant.t.sol)

    function testFuzz_onlyGov(address caller) public {
        vm.assume(caller != gov);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.startPrank(caller);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.pay(id, address(usdc), acme, 1, 0, dl);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.payLarge(id, address(usdc), acme, 1_000e6, 0, dl);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.agentPay(id, address(usdc), acme, 1, 0, dl);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.agentAutoPay(id, address(usdc), cloud, 1, 0, dl);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.swap(id, ethUsdc, true, 1, dl);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.agentSwap(id, ethUsdc, true, 1, dl);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.setTokenPolicy(address(usdc), _stablePolicy());
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.setRecipient(caller, true);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.setAutoPay(true, caller, address(usdc), 1);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.setPool(notAllowed, true, true);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.setAdapter(caller);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.setSwapParams(1, 1);
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.pause();
        vm.expectRevert(BusinessTreasury.OnlyGov.selector);
        vault.unpause();
        vm.stopPrank();
    }

    // ------------------------------------------------------------ pay / payLarge

    function test_payAtFastCap() public {
        vm.prank(gov);
        vault.pay(_id(), address(usdc), acme, 500e6, _ref("INV-1"), _dl());
        assertEq(usdc.balanceOf(acme), 500e6);
    }

    function test_payAboveFastCapReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.AboveFastCap.selector);
        vault.pay(id, address(usdc), acme, 500e6 + 1, 0, dl);
    }

    function test_payLargeAtFastCapReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.AtOrBelowFastCap.selector);
        vault.payLarge(id, address(usdc), acme, 500e6, 0, dl);
    }

    function test_payLargeAboveFastCap() public {
        vm.prank(gov);
        vault.payLarge(_id(), address(usdc), acme, 500e6 + 1, 0, uint64(block.timestamp + 72 hours));
        assertEq(usdc.balanceOf(acme), 500e6 + 1);
    }

    function test_payEthBothPaths() public {
        vm.startPrank(gov);
        vault.pay(_id(), ETH, acme, 0.2 ether, 0, _dl());
        vault.payLarge(_id(), ETH, acme, 1.5 ether, 0, _dl());
        vm.stopPrank();
        assertEq(acme.balance, 1.7 ether);
    }

    function test_payEthCapPlusOneReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.AboveFastCap.selector);
        vault.pay(id, ETH, acme, 0.2 ether + 1, 0, dl);
    }

    function test_payOpenUSD() public {
        vm.prank(gov);
        vault.pay(_id(), address(ousd), acme, 400e6, 0, _dl());
        assertEq(ousd.balanceOf(acme), 400e6);
    }

    function test_payToNonSupplierReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.NotSupplier.selector, stranger));
        vault.pay(id, address(usdc), stranger, 1e6, 0, dl);
    }

    function test_replayReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.startPrank(gov);
        vault.pay(id, address(usdc), acme, 1e6, 0, dl);
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.RequestUsed.selector, id));
        vault.pay(id, address(usdc), acme, 1e6, 0, dl);
        vm.stopPrank();
    }

    function test_expiredReverts() public {
        bytes32 id = _id();
        uint64 dl = uint64(block.timestamp - 1);
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.Expired.selector, dl));
        vault.pay(id, address(usdc), acme, 1e6, 0, dl);
    }

    function test_sharedDailyLimit() public {
        vm.startPrank(gov);
        for (uint256 i; i < 10; ++i) {
            vault.pay(_id(), address(usdc), acme, 500e6, 0, _dl()); // 5,000 total
        }
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.DailyLimit.selector, 0, address(usdc)));
        vault.pay(id, address(usdc), acme, 1, 0, dl);
        vm.stopPrank();

        vm.warp(block.timestamp + 1 days); // new day, budget resets
        vm.prank(gov);
        vault.pay(_id(), address(usdc), acme, 1, 0, _dl());
    }

    function test_disabledTokenReverts() public {
        BusinessTreasury.TokenPolicy memory p = _stablePolicy();
        p.enabled = false;
        vm.prank(gov);
        vault.setTokenPolicy(address(ousd), p);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.TokenDisabled.selector, address(ousd)));
        vault.pay(id, address(ousd), acme, 1, 0, dl);
    }

    // ------------------------------------------------------------ supported assets only

    function testFuzz_cannotEnableUnsupportedAsset(address token) public {
        vm.assume(token != address(usdc) && token != address(ousd) && token != ETH);
        vm.prank(gov); // even 0xGov, through the 24h path, can't add a fourth asset
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.UnsupportedAsset.selector, token));
        vault.setTokenPolicy(token, _stablePolicy());
    }

    function test_unsupportedTokenCannotBePaidOut() public {
        OpenUSD rogue = new OpenUSD();
        rogue.mint(address(vault), 1_000e6); // anyone can deposit it...
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov); // ...but it can never leave through a payment
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.TokenDisabled.selector, address(rogue)));
        vault.pay(id, address(rogue), acme, 1e6, 0, dl);
    }

    function test_supportedAssetCanStillBeDisabledAndReenabled() public {
        BusinessTreasury.TokenPolicy memory p = _stablePolicy();
        p.enabled = false;
        vm.startPrank(gov);
        vault.setTokenPolicy(address(ousd), p);
        assertFalse(vault.tokenPolicy(address(ousd)).enabled);
        p.enabled = true;
        vault.setTokenPolicy(address(ousd), p);
        assertTrue(vault.tokenPolicy(address(ousd)).enabled);
        vm.stopPrank();
    }

    function test_ethSendFailureReverts() public {
        address bad = address(new RejectsEth());
        vm.startPrank(gov);
        vault.setRecipient(bad, true);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.EthSendFailed.selector);
        vault.pay(id, ETH, bad, 0.1 ether, 0, dl);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ agentPay

    function test_agentPayCaps() public {
        vm.startPrank(gov);
        vault.agentPay(_id(), address(usdc), acme, 200e6, 0, _dl());
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.AboveAgentCap.selector);
        vault.agentPay(id, address(usdc), acme, 200e6 + 1, 0, dl);
        for (uint256 i; i < 4; ++i) {
            vault.agentPay(_id(), address(usdc), acme, 200e6, 0, _dl()); // 1,000 total
        }
        id = _id();
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.DailyLimit.selector, 1, address(usdc)));
        vault.agentPay(id, address(usdc), acme, 1, 0, dl);
        vm.stopPrank();
        // agent payments also count against the shared pay budget
        assertEq(vault.spentToday(0, address(usdc)), 1_000e6);
    }

    // ------------------------------------------------------------ agentAutoPay

    function test_autoPayHappyPath() public {
        vm.prank(gov);
        vault.agentAutoPay(_id(), address(usdc), cloud, 89e6, _ref("CH-1"), _dl());
        assertEq(usdc.balanceOf(cloud), 89e6);
        assertTrue(vault.invoicePaid(_ref("CH-1")));
    }

    function test_autoPayDisabledReverts() public {
        vm.startPrank(gov);
        vault.setAutoPay(false, cloud, address(usdc), 150e6);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.AutoPayDisabled.selector);
        vault.agentAutoPay(id, address(usdc), cloud, 1e6, _ref("x"), dl);
        vm.stopPrank();
    }

    function test_autoPayNonEligibleSupplierReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov); // acme is a supplier but has no auto-pay cap
        vm.expectRevert(BusinessTreasury.SupplierMonthlyCap.selector);
        vault.agentAutoPay(id, address(usdc), acme, 1e6, _ref("x"), dl);
    }

    function test_autoPayDuplicateInvoiceReverts() public {
        vm.startPrank(gov);
        vault.agentAutoPay(_id(), address(usdc), cloud, 10e6, _ref("CH-1"), _dl());
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.InvoiceAlreadyPaid.selector, _ref("CH-1")));
        vault.agentAutoPay(id, address(usdc), cloud, 10e6, _ref("CH-1"), dl);
        vm.stopPrank();
    }

    function test_autoPayMonthlyCapReverts() public {
        vm.startPrank(gov);
        vault.agentAutoPay(_id(), address(usdc), cloud, 100e6, _ref("a"), _dl());
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.SupplierMonthlyCap.selector);
        vault.agentAutoPay(id, address(usdc), cloud, 51e6, _ref("b"), dl); // 151 > 150
        vm.stopPrank();
    }

    function test_autoPayAboveAutoCapReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.AboveAutoCap.selector);
        vault.agentAutoPay(id, address(usdc), cloud, 100e6 + 1, _ref("x"), dl);
    }

    // ------------------------------------------------------------ swaps

    function test_staffSwapUsdcToOusd() public {
        uint256 beforeOut = ousd.balanceOf(address(vault));
        vm.prank(gov);
        bool zeroForOne = address(usdc) < address(ousd);
        uint256 out = vault.swap(_id(), usdcOusd, zeroForOne, 1_000e6, _dl());
        assertEq(out, 1_000e6);
        assertEq(ousd.balanceOf(address(vault)) - beforeOut, 1_000e6);
        assertEq(usdc.allowance(address(vault), address(adapter)), 0);
    }

    function test_staffSwapEthToUsdcAndBack() public {
        adapter.setRate(3000e6, 1 ether); // 1 ETH = 3000 USDC
        vm.prank(gov);
        uint256 out = vault.swap(_id(), ethUsdc, true, 0.1 ether, _dl());
        assertEq(out, 300e6);

        adapter.setRate(1 ether, 3000e6);
        uint256 ethBefore = address(vault).balance;
        vm.prank(gov);
        out = vault.swap(_id(), ethUsdc, false, 300e6, _dl());
        assertEq(out, 0.1 ether);
        assertEq(address(vault).balance - ethBefore, 0.1 ether);
    }

    function test_swapNotAllowedPoolReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.PoolNotAllowed.selector);
        vault.swap(id, notAllowed, true, 0.1 ether, dl);
    }

    function test_swapCapReverts() public {
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.AboveSwapCap.selector);
        vault.swap(id, ethUsdc, true, 0.4 ether + 1, dl);
    }

    function test_agentSwapLimits() public {
        bool z = address(usdc) < address(ousd);
        vm.startPrank(gov);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.AboveAgentSwapCap.selector);
        vault.agentSwap(id, usdcOusd, z, 200e6 + 1, dl);

        for (uint256 i; i < 5; ++i) {
            vault.agentSwap(_id(), usdcOusd, z, 200e6, _dl()); // 1,000 = daily budget
        }
        id = _id();
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.DailyLimit.selector, 4, address(usdc)));
        vault.agentSwap(id, usdcOusd, z, 1, dl);
        vm.stopPrank();
    }

    function test_eleventhAgentSwapReverts() public {
        vm.startPrank(gov);
        for (uint256 i; i < 10; ++i) {
            vault.agentSwap(_id(), ethUsdc, true, 0.01 ether, _dl());
        }
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.TooManyAgentSwaps.selector);
        vault.agentSwap(id, ethUsdc, true, 0.01 ether, dl);
        vm.stopPrank();
    }

    function test_agentSwapNonAgentPoolReverts() public {
        vm.prank(gov);
        vault.setPool(ethOusd, true, false); // staff only
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.PoolNotAllowed.selector);
        vault.agentSwap(id, ethOusd, true, 0.01 ether, dl);
    }

    function test_swapOutputMustReturnToVault() public {
        adapter.setSteal(true);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.BadSwapOutput.selector);
        vault.swap(id, ethUsdc, true, 0.1 ether, dl);
    }

    function test_hookPoolsRejected() public {
        PoolKey memory k = ethUsdc;
        k.hooks = IHooks(address(0x1234));
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.BadConfig.selector);
        vault.setPool(k, true, true);
    }

    function test_slippageLimitEnforced() public {
        vm.prank(gov);
        vm.expectRevert(BusinessTreasury.BadConfig.selector);
        vault.setSwapParams(1_001, 10);
    }

    // ------------------------------------------------------------ pause

    function test_pauseBlocksAllMoneyFunctions() public {
        vm.startPrank(gov);
        vault.pause();
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(BusinessTreasury.IsPaused.selector);
        vault.pay(id, address(usdc), acme, 1, 0, dl);
        vm.expectRevert(BusinessTreasury.IsPaused.selector);
        vault.payLarge(id, address(usdc), acme, 1_000e6, 0, dl);
        vm.expectRevert(BusinessTreasury.IsPaused.selector);
        vault.agentPay(id, address(usdc), acme, 1, 0, dl);
        vm.expectRevert(BusinessTreasury.IsPaused.selector);
        vault.agentAutoPay(id, address(usdc), cloud, 1, 0, dl);
        vm.expectRevert(BusinessTreasury.IsPaused.selector);
        vault.swap(id, ethUsdc, true, 1, dl);
        vm.expectRevert(BusinessTreasury.IsPaused.selector);
        vault.agentSwap(id, ethUsdc, true, 1, dl);

        vault.unpause();
        vault.pay(id, address(usdc), acme, 1, 0, dl);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ config setters

    function test_setRecipientRemovesSupplier() public {
        vm.startPrank(gov);
        vault.setRecipient(acme, false);
        bytes32 id = _id();
        uint64 dl = _dl();
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.NotSupplier.selector, acme));
        vault.pay(id, address(usdc), acme, 1, 0, dl);
        vm.stopPrank();
    }
}
