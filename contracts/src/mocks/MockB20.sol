// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {IB20} from "../interfaces/IB20.sol";

/// @title Testnet stand-in for the Base B20 tokenized-stock token.
/// @notice Plain OpenZeppelin ERC-20 plus the B20 multiplier, policy and
///         blocklist semantics, so eligibility failures revert at the token
///         itself instead of at a flag the escrow checks. Owner is the
///         deployer, which in tests is the test contract.
contract MockB20 is ERC20, Ownable, IB20 {
    uint256 private _multiplier = 1e18;
    uint8 private immutable _tokenDecimals;
    mapping(bytes32 => mapping(address => bool)) private _policy;
    mapping(bytes32 => bool) private _policyConfigured;
    mapping(address => bool) private _blocked;

    /// @param name_ ERC-20 name.
    /// @param symbol_ ERC-20 symbol.
    /// @param decimals_ Token decimals; real B20 tokenized stocks report 8.
    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) Ownable(msg.sender) {
        _tokenDecimals = decimals_;
    }

    /// @notice Mints `amount` raw units to `to`; owner only.
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    /// @notice Sets the 18-decimal share multiplier used by `toUIAmount`.
    function setMultiplier(uint256 wad) external onlyOwner {
        // no event: mock-only display value, nothing subscribes to it
        // forge-lint: disable-next-line(missing-events-arithmetic)
        _multiplier = wad;
    }

    /// @notice Configures `account` under `policyId` and marks the id as existing.
    function setPolicy(bytes32 policyId, address account, bool allowed) external onlyOwner {
        _policy[policyId][account] = allowed;
        _policyConfigured[policyId] = true;
    }

    /// @notice Blocks or unblocks `account`; blocked accounts cannot send or receive.
    function setBlocked(address account, bool blocked) external onlyOwner {
        _blocked[account] = blocked;
    }

    /// @notice Token decimals as passed to the constructor.
    function decimals() public view override(ERC20, IB20) returns (uint8) {
        return _tokenDecimals;
    }

    /// @notice ERC-20 balance in raw units, resolved through ERC20 storage.
    function balanceOf(address account) public view override(ERC20, IB20) returns (uint256) {
        return super.balanceOf(account);
    }

    /// @notice Raw-unit transfer; blocked accounts revert `TransferBlocked` via `_update`.
    function transfer(address to, uint256 amount) public virtual override(ERC20, IB20) returns (bool) {
        return super.transfer(to, amount);
    }

    /// @notice Raw-unit allowance transfer; same blocklist rule as `transfer`.
    function transferFrom(address from, address to, uint256 amount) public override(ERC20, IB20) returns (bool) {
        return super.transferFrom(from, to, amount);
    }

    /// @inheritdoc IB20
    function multiplier() external view returns (uint256 wad) {
        return _multiplier;
    }

    /// @inheritdoc IB20
    function uiMultiplier() external view returns (uint256) {
        return _multiplier;
    }

    /// @inheritdoc IB20
    function toUIAmount(uint256 raw) external view returns (uint256) {
        return raw * _multiplier / 1e18;
    }

    /// @inheritdoc IB20
    function policyExists(bytes32 policyId) external view returns (bool) {
        return _policyConfigured[policyId];
    }

    /// @inheritdoc IB20
    function isAuthorized(bytes32 policyId, address account) external view returns (bool) {
        return _policy[policyId][account];
    }

    /// @dev Reverts `TransferBlocked` when either side of a transfer is blocked, so an
    ///      ineligible payout fails inside the token, not in escrow bookkeeping.
    function _update(address from, address to, uint256 value) internal override {
        if (_blocked[from] || _blocked[to]) {
            revert IB20.TransferBlocked();
        }
        super._update(from, to, value);
    }
}
