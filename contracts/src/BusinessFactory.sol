// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {BusinessTreasury} from "./BusinessTreasury.sol";

/// @title BusinessFactory
/// @notice Deploys one BusinessTreasury clone per business at a CREATE2 address keyed by its
///         Bloxchain governance account. Called THROUGH Bloxchain: msg.sender is the business's 0xGov,
///         so only that account can create its own vault.
contract BusinessFactory {
    address public immutable implementation;
    /// @notice The one Uniswap v4 hook (TreasuryGuardHook) vaults may trade through; address(0) = none.
    ///         Fixed at deploy, like the asset list.
    address public immutable approvedHook;

    /// @notice The only assets any vault from this factory may ever enable (spec §4.2:
    ///         USDC, OpenUSD, native ETH = address(0)). Fixed at deploy; there is no setter.
    address[] internal _supportedAssets;
    mapping(address asset => bool) public isSupportedAsset;

    mapping(bytes32 businessId => address) public treasuryOf;
    mapping(address gov => address) public vaultOfGov;
    mapping(address vault => bool) public isVault;

    event BusinessCreated(bytes32 indexed businessId, address indexed gov, address vault);
    event SupportedAsset(address indexed asset);

    error AlreadyExists();
    error BadBusinessId();
    error BadAssetList();

    constructor(address implementation_, address[] memory supportedAssets_, address approvedHook_) {
        if (supportedAssets_.length == 0) revert BadAssetList();
        implementation = implementation_;
        approvedHook = approvedHook_;
        for (uint256 i; i < supportedAssets_.length; ++i) {
            address a = supportedAssets_[i];
            if (isSupportedAsset[a]) revert BadAssetList(); // no duplicates
            isSupportedAsset[a] = true;
            _supportedAssets.push(a);
            emit SupportedAsset(a);
        }
    }

    function supportedAssets() external view returns (address[] memory) {
        return _supportedAssets;
    }

    /// @notice The vault address a governance account will get. Known before it exists, so it can be
    ///         allowlisted in Bloxchain during onboarding.
    function predictVault(address gov) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(gov));
    }

    /// @notice Create the caller's vault. msg.sender becomes the vault's governance.
    function createBusiness(bytes32 businessId, BusinessTreasury.InitConfig calldata cfg)
        external
        returns (address vault)
    {
        if (businessId == bytes32(0)) revert BadBusinessId();
        if (treasuryOf[businessId] != address(0) || vaultOfGov[msg.sender] != address(0)) revert AlreadyExists();

        vault = Clones.cloneDeterministic(implementation, _salt(msg.sender));
        BusinessTreasury(payable(vault)).initialize(msg.sender, cfg);

        treasuryOf[businessId] = vault;
        vaultOfGov[msg.sender] = vault;
        isVault[vault] = true;
        emit BusinessCreated(businessId, msg.sender, vault);
    }

    function _salt(address gov) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(gov)));
    }
}
