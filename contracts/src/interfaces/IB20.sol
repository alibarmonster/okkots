// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Minimal B20 token surface seen by product code.
/// @notice Standard ERC-20 entry points plus the B20 multiplier and policy
///         view helpers. Product code compiles against this interface only,
///         so no B20 precompile types leak into contracts or tests.
interface IB20 {
    /// @notice A transfer failed because the sender or the recipient is blocked.
    error TransferBlocked();

    /// @notice Raw-unit balance of `account`.
    function balanceOf(address account) external view returns (uint256);

    /// @notice Moves `amount` raw units; reverts `TransferBlocked` if either side is blocked.
    function transfer(address to, uint256 amount) external returns (bool);

    /// @notice Moves `amount` raw units on allowance; same blocklist rule as `transfer`.
    function transferFrom(address from, address to, uint256 amount) external returns (bool);

    /// @notice Token decimals; real B20 tokenized stocks report 8.
    function decimals() external view returns (uint8);

    /// @return wad 18-decimal multiplier that converts raw units to shares.
    function multiplier() external view returns (uint256 wad);

    /// @return Current 18-decimal UI multiplier.
    function uiMultiplier() external view returns (uint256);

    /// @notice Display-only share amount for `raw` raw units; never used for storage.
    function toUIAmount(uint256 raw) external view returns (uint256);

    /// @return True only for policy ids that were configured on the token.
    function policyExists(bytes32 policyId) external view returns (bool);

    /// @return Whether `account` may receive under `policyId`; never reverts, false for
    ///         unknown ids, so callers must check `policyExists` first.
    function isAuthorized(bytes32 policyId, address account) external view returns (bool);
}
