// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {BusinessTreasury} from "../../src/BusinessTreasury.sol";
import {BusinessFactory} from "../../src/BusinessFactory.sol";
import {OpenUSD} from "../../src/test-helpers/OpenUSD.sol";
import {MockAdapter} from "../mocks/MockAdapter.sol";

/// @dev Nimbus Labs vault (spec §17 numbers). `gov` stands in for the Bloxchain account 0xGov.
abstract contract TreasuryFixture is Test {
    address constant ETH = address(0);

    OpenUSD usdc; // OpenUSD-type token standing in for Circle USDC in unit tests
    OpenUSD ousd;
    MockAdapter adapter;
    BusinessTreasury impl;
    BusinessFactory factory;
    BusinessTreasury vault;

    address gov = makeAddr("0xGov");
    address acme = makeAddr("Acme Design");
    address cloud = makeAddr("CloudHost");
    address stranger = makeAddr("stranger");
    bytes32 constant BUSINESS = keccak256("nimbus-labs");

    PoolKey ethUsdc;
    PoolKey ethOusd;
    PoolKey usdcOusd;
    PoolKey notAllowed;

    uint256 nonce;

    function setUp() public virtual {
        vm.warp(1_750_000_000);
        usdc = new OpenUSD();
        ousd = new OpenUSD();
        adapter = new MockAdapter();
        vm.deal(address(adapter), 1_000 ether);
        impl = new BusinessTreasury();
        factory = new BusinessFactory(address(impl), _assets(), address(0));

        ethUsdc = _key(ETH, address(usdc), 500, 10);
        ethOusd = _key(ETH, address(ousd), 500, 10);
        usdcOusd = _key(address(usdc), address(ousd), 100, 1);
        notAllowed = _key(ETH, address(usdc), 3000, 60);

        vm.prank(gov);
        vault = BusinessTreasury(payable(factory.createBusiness(BUSINESS, _config())));

        usdc.mint(address(vault), 100_000e6);
        ousd.mint(address(vault), 100_000e6);
        vm.deal(address(vault), 50 ether);
    }

    /// @dev The spec's three assets: USDC, OpenUSD, native ETH.
    function _assets() internal view returns (address[] memory a) {
        a = new address[](3);
        a[0] = address(usdc);
        a[1] = address(ousd);
        a[2] = ETH;
    }

    function _key(address a, address b, uint24 fee, int24 spacing) internal pure returns (PoolKey memory) {
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        return PoolKey(Currency.wrap(c0), Currency.wrap(c1), fee, spacing, IHooks(address(0)));
    }

    function _stablePolicy() internal pure returns (BusinessTreasury.TokenPolicy memory) {
        return BusinessTreasury.TokenPolicy({
            enabled: true,
            fastCap: 500e6,
            dailyLimit: 5_000e6,
            agentCap: 200e6,
            agentDailyLimit: 1_000e6,
            autoCap: 100e6,
            autoDailyLimit: 300e6,
            swapCap: 1_000e6,
            dailySwapLimit: 10_000e6,
            agentSwapCap: 200e6,
            agentDailySwapLimit: 1_000e6
        });
    }

    function _ethPolicy() internal pure returns (BusinessTreasury.TokenPolicy memory) {
        return BusinessTreasury.TokenPolicy({
            enabled: true,
            fastCap: 0.2 ether,
            dailyLimit: 2 ether,
            agentCap: 0.08 ether,
            agentDailyLimit: 0.4 ether,
            autoCap: 0.04 ether,
            autoDailyLimit: 0.12 ether,
            swapCap: 0.4 ether,
            dailySwapLimit: 4 ether,
            agentSwapCap: 0.08 ether,
            agentDailySwapLimit: 0.4 ether
        });
    }

    function _config() internal view returns (BusinessTreasury.InitConfig memory cfg) {
        cfg.adapter = address(adapter);
        cfg.maxSlippageBps = 50;
        cfg.maxAgentSwapsPerDay = 10;
        cfg.autoPayEnabled = true;

        cfg.tokens = new BusinessTreasury.TokenInit[](3);
        cfg.tokens[0] = BusinessTreasury.TokenInit(address(usdc), _stablePolicy());
        cfg.tokens[1] = BusinessTreasury.TokenInit(address(ousd), _stablePolicy());
        cfg.tokens[2] = BusinessTreasury.TokenInit(ETH, _ethPolicy());

        cfg.suppliers = new address[](2);
        cfg.suppliers[0] = acme;
        cfg.suppliers[1] = cloud;

        cfg.autoPay = new BusinessTreasury.AutoPayInit[](1);
        cfg.autoPay[0] = BusinessTreasury.AutoPayInit(cloud, address(usdc), 150e6);

        cfg.pools = new BusinessTreasury.PoolInit[](3);
        cfg.pools[0] = BusinessTreasury.PoolInit(ethUsdc, true, true);
        cfg.pools[1] = BusinessTreasury.PoolInit(ethOusd, true, true);
        cfg.pools[2] = BusinessTreasury.PoolInit(usdcOusd, true, true);
    }

    function _id() internal returns (bytes32) {
        return keccak256(abi.encode("req", ++nonce));
    }

    function _dl() internal view returns (uint64) {
        return uint64(block.timestamp + 30 minutes);
    }

    function _ref(string memory s) internal pure returns (bytes32) {
        return keccak256(bytes(s));
    }
}
