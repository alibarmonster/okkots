// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title Testnet stand-in for USDC.
/// @notice Plain 6-decimal ERC-20 with an unrestricted `mint` so anyone
///         can faucet test dollars on Base Sepolia. Payment-only: the
///         escrow's `setApprovedToken` refuses to register a pay token as
///         gifteable stock.
contract MockUSDC is ERC20 {
    constructor() ERC20("Mock USDC", "USDC") {}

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
