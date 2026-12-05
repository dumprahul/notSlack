// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BusinessFactory} from "../src/BusinessFactory.sol";
import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {OpenUSD} from "../src/test-helpers/OpenUSD.sol";
import {TreasuryFixture} from "./utils/TreasuryFixture.sol";

contract BusinessFactoryTest is TreasuryFixture {
    function test_vaultLandsAtPredictedAddress() public view {
        assertEq(address(vault), factory.predictVault(gov));
        assertEq(factory.treasuryOf(BUSINESS), address(vault));
        assertEq(factory.vaultOfGov(gov), address(vault));
        assertTrue(factory.isVault(address(vault)));
    }

    function testFuzz_callerBecomesGovernance(address otherGov) public {
        vm.assume(otherGov != gov && otherGov != address(0));
        address predicted = factory.predictVault(otherGov);
        vm.prank(otherGov);
        address v = factory.createBusiness(keccak256(abi.encode(otherGov)), _config());
        assertEq(v, predicted);
        // Only the account that called createBusiness governs the vault.
        assertEq(BusinessTreasury(payable(v)).governance(), otherGov);
    }

    function test_oneVaultPerGov() public {
        vm.prank(gov);
        vm.expectRevert(BusinessFactory.AlreadyExists.selector);
        factory.createBusiness(keccak256("another"), _config());
    }

    function test_businessIdUnique() public {
        vm.prank(stranger);
        vm.expectRevert(BusinessFactory.AlreadyExists.selector);
        factory.createBusiness(BUSINESS, _config());
    }

    function test_zeroBusinessIdReverts() public {
        vm.prank(stranger);
        vm.expectRevert(BusinessFactory.BadBusinessId.selector);
        factory.createBusiness(bytes32(0), _config());
    }

    // ------------------------------------------------------------ supported assets

    function test_supportedAssetsAreExactlyTheThree() public view {
        address[] memory a = factory.supportedAssets();
        assertEq(a.length, 3);
        assertEq(a[0], address(usdc));
        assertEq(a[1], address(ousd));
        assertEq(a[2], ETH);
        assertTrue(factory.isSupportedAsset(address(usdc)));
        assertTrue(factory.isSupportedAsset(address(ousd)));
        assertTrue(factory.isSupportedAsset(ETH));
    }

    function testFuzz_otherAssetsUnsupported(address token) public view {
        vm.assume(token != address(usdc) && token != address(ousd) && token != ETH);
        assertFalse(factory.isSupportedAsset(token));
    }

    function test_constructorRejectsEmptyList() public {
        vm.expectRevert(BusinessFactory.BadAssetList.selector);
        new BusinessFactory(address(impl), new address[](0), address(0));
    }

    function test_constructorRejectsDuplicates() public {
        address[] memory a = new address[](2);
        a[0] = address(usdc);
        a[1] = address(usdc);
        vm.expectRevert(BusinessFactory.BadAssetList.selector);
        new BusinessFactory(address(impl), a, address(0));
    }

    function test_createBusinessRejectsUnsupportedAsset() public {
        address rogue = address(new OpenUSD());
        BusinessTreasury.InitConfig memory cfg = _config();
        cfg.tokens[1] = BusinessTreasury.TokenInit(rogue, _stablePolicy());
        address otherGov = makeAddr("other-gov");
        vm.prank(otherGov);
        vm.expectRevert(abi.encodeWithSelector(BusinessTreasury.UnsupportedAsset.selector, rogue));
        factory.createBusiness(keccak256("other"), cfg);
    }

    function test_predictBeforeCreate() public {
        address future = makeAddr("future-gov");
        address predicted = factory.predictVault(future);
        assertEq(predicted.code.length, 0);
        vm.prank(future);
        factory.createBusiness(keccak256("future"), _config());
        assertGt(predicted.code.length, 0);
    }
}
