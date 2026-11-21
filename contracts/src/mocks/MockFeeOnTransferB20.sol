// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {MockB20} from "./MockB20.sol";

/// @title Adversarial B20 stand-in that skims a fee on outgoing transfers.
/// @notice `transfer` delivers only `amount - feeBps/10_000` raw units and
///         leaves the fee with the sender; `transferFrom` stays exact so
///         deposits still clear the escrow's pull guard. Every escrow
///         payout must reject this token instead of settling short.
contract MockFeeOnTransferB20 is MockB20 {
    /// @notice Outgoing-transfer fee in basis points.
    uint256 public immutable feeBps;

    /// @param name_ ERC-20 name.
    /// @param symbol_ ERC-20 symbol.
    /// @param feeBps_ Fee skimmed by `transfer`, in basis points.
    constructor(string memory name_, string memory symbol_, uint256 feeBps_) MockB20(name_, symbol_, 18) {
        feeBps = feeBps_;
    }

    /// @notice Delivers `amount - fee` raw units; the fee stays with the
    ///         sender, mimicking a deflationary payout.
    function transfer(address to, uint256 amount) public override returns (bool) {
        // no event: mock-only fee, nothing subscribes to it
        // forge-lint: disable-next-line(missing-events-arithmetic)
        uint256 fee = amount * feeBps / 10_000;
        return super.transfer(to, amount - fee);
    }
}
