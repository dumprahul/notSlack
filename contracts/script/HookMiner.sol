// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Hooks} from "v4-core/libraries/Hooks.sol";

/// @notice Finds a CREATE2 salt whose address carries exactly the hook permission bits v4 reads from it.
library HookMiner {
    uint160 internal constant FLAG_MASK = Hooks.ALL_HOOK_MASK;
    uint256 internal constant MAX_LOOP = 400_000;

    /// @param deployer   the CREATE2 deployer (forge's CREATE2 factory in scripts, the test contract in tests)
    /// @param flags      exact permission bits, e.g. AFTER_INITIALIZE | BEFORE_SWAP | AFTER_SWAP
    /// @param initCode   creationCode ++ abi.encode(constructor args)
    function find(address deployer, uint160 flags, bytes memory initCode, uint256 startSalt)
        internal
        pure
        returns (address hook, bytes32 salt)
    {
        bytes32 codeHash = keccak256(initCode);
        for (uint256 i = startSalt; i < startSalt + MAX_LOOP; ++i) {
            salt = bytes32(i);
            hook = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, codeHash)))));
            if (uint160(hook) & FLAG_MASK == flags) return (hook, salt);
        }
        revert("HookMiner: no salt found");
    }
}
