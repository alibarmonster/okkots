// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20Permit, ERC20} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title Testnet stand-in for native USDC on Base.
/// @notice 6-decimal EIP-2612 permit token with an unrestricted `mint` so
///         anyone can faucet test dollars on Base Sepolia. Payment-only:
///         the escrow's `setApprovedToken` refuses to register a pay
///         token as gifteable stock. Native USDC on Base supports
///         EIP-2612 permit, and the escrow requires permit support for
///         every enabled pay token, so the mock matches the real token's
///         surface.
contract MockUSDC is ERC20Permit {
    constructor() ERC20("Mock USDC", "USDC") ERC20Permit("Mock USDC") {}

    /// @notice Testnet faucet; unrestricted on purpose.
    /// @param to Recipient of the minted dollars.
    /// @param amount Raw 6-decimal units to mint.
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice Payment tokens report 6 decimals, like real USDC on Base.
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
