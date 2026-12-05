// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title OpenUSD
/// @notice Open-mint test stablecoin for notSlack on Base Sepolia. 6 decimals, like USDC.
/// @dev TESTNET ONLY. Anyone can mint any amount to any address. Never deploy to mainnet.
contract OpenUSD is ERC20 {
    event Minted(address indexed minter, address indexed to, uint256 amount);

    constructor() ERC20("OpenUSD", "OpenUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mint test tokens. No access control by design.
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
        emit Minted(msg.sender, to, amount);
    }

    /// @notice Convenience: mint to yourself.
    function mint(uint256 amount) external {
        _mint(msg.sender, amount);
        emit Minted(msg.sender, msg.sender, amount);
    }
}
