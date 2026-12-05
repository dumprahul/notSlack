// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BusinessTreasury} from "../src/BusinessTreasury.sol";
import {TreasuryFixture} from "./utils/TreasuryFixture.sol";

/// @dev Calls random vault functions from random NON-gov senders and counts any that succeed.
contract NonGovHandler is Test {
    BusinessTreasury public vault;
    address public gov;
    address token;
    address supplier;
    PoolKey pool;
    uint256 public nonGovSuccesses;

    constructor(BusinessTreasury v, address g, address t, address s, PoolKey memory k) {
        vault = v;
        gov = g;
        token = t;
        supplier = s;
        pool = k;
    }

    function call(uint256 selectorSeed, address sender, uint256 amount, bytes32 id) external {
        if (sender == gov) sender = address(uint160(gov) + 1);
        amount = bound(amount, 0, 10_000e6);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory data;
        uint256 s = selectorSeed % 14;
        if (s == 0) data = abi.encodeCall(vault.pay, (id, token, supplier, amount, 0, dl));
        else if (s == 1) data = abi.encodeCall(vault.payLarge, (id, token, supplier, amount, 0, dl));
        else if (s == 2) data = abi.encodeCall(vault.agentPay, (id, token, supplier, amount, 0, dl));
        else if (s == 3) data = abi.encodeCall(vault.agentAutoPay, (id, token, supplier, amount, id, dl));
        else if (s == 4) data = abi.encodeCall(vault.swap, (id, pool, true, amount, dl));
        else if (s == 5) data = abi.encodeCall(vault.agentSwap, (id, pool, true, amount, dl));
        else if (s == 6) data = abi.encodeCall(vault.setRecipient, (sender, true));
        else if (s == 7) data = abi.encodeCall(vault.setAutoPay, (true, sender, token, amount));
        else if (s == 8) data = abi.encodeCall(vault.setPool, (pool, true, true));
        else if (s == 9) data = abi.encodeCall(vault.setAdapter, (sender));
        else if (s == 10) data = abi.encodeCall(vault.setSwapParams, (uint16(amount % 1000), 255));
        else if (s == 11) data = abi.encodeCall(vault.pause, ());
        else if (s == 12) data = abi.encodeCall(vault.unpause, ());
        else data = abi.encodeCall(vault.setTokenPolicy, (token, vault.tokenPolicy(token)));

        vm.prank(sender);
        (bool ok,) = address(vault).call(data);
        if (ok) nonGovSuccesses++;
    }
}

contract VaultInvariantTest is TreasuryFixture {
    NonGovHandler handler;
    bytes32 snapshotHash;

    function setUp() public override {
        super.setUp();
        handler = new NonGovHandler(vault, gov, address(usdc), acme, ethUsdc);
        targetContract(address(handler));
        snapshotHash = _stateHash();
    }

    function _stateHash() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                vault.paused(),
                address(vault.adapter()),
                vault.maxSlippageBps(),
                vault.autoPayEnabled(),
                usdc.balanceOf(address(vault)),
                address(vault).balance,
                vault.tokenPolicy(address(usdc))
            )
        );
    }

    /// @notice GOLDEN RULE: no caller other than 0xGov ever changes vault state.
    function invariant_onlyGovChangesState() public view {
        assertEq(handler.nonGovSuccesses(), 0);
        assertEq(_stateHash(), snapshotHash);
    }
}
