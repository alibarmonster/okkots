// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Chainlink aggregator surface used by the escrow for cost basis.
/// @notice Trimmed to the two calls the escrow makes; the full Chainlink
///         interface (description, version, historical rounds) is not needed.
interface AggregatorV3Interface {
    /// @notice Feed decimals (Chainlink equity feeds use 8).
    function decimals() external view returns (uint8);

    /// @notice Latest round; B20 equity feeds publish total-return prices.
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}
