// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Total-return value and share math for B20 gifts.
/// @notice Value is raw units times the feed price only: B20 equity feeds
///         already publish underlying price × multiplier, so applying the
///         multiplier again double-counts splits and dividends. Percent
///         change compares feed answers directly for the same reason, which
///         also keeps P&L honest across corporate actions.
library ValueMath {
    /// @notice USD value of a raw B20 amount at a total-return feed price.
    /// @dev Raw units at the token's own decimals times the 8-decimal feed
    ///      price, scaled back by 10**tokenDecimals, floored. The token
    ///      multiplier must never be applied here.
    /// @param rawAmount Raw B20 units at `tokenDecimals` scale.
    /// @param feedPrice Total-return Chainlink answer, 8 decimals.
    /// @param tokenDecimals Decimals the token reports; the registry accepts 1..18.
    /// @return 8-decimal USD value; reverts (Panic 0x11) on multiplication overflow.
    function valueUSD(uint256 rawAmount, uint256 feedPrice, uint8 tokenDecimals) internal pure returns (uint256) {
        return rawAmount * feedPrice / 10 ** uint256(tokenDecimals);
    }

    /// @notice Basis-point change between two total-return feed answers.
    /// @dev Floored toward negative infinity so partial basis points round the
    ///      same way regardless of sign. Multiplier cancels in the ratio and
    ///      is deliberately absent.
    /// @param feedAtDeposit Feed answer captured at deposit, 8 decimals.
    /// @param feedNow Current feed answer, 8 decimals.
    /// @return Signed basis-point change; reverts (Panic 0x12) when
    ///         `feedAtDeposit` is zero.
    function percentChange(uint256 feedAtDeposit, uint256 feedNow) internal pure returns (int256) {
        // casting to 'int256' is safe because feed answers are positive prices far below 2^255
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 at = int256(feedAtDeposit);
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 scaled = (int256(feedNow) - at) * 10_000;
        int256 result = scaled / at;
        if (scaled < 0 && scaled % at != 0) {
            result -= 1;
        }
        return result;
    }
}
