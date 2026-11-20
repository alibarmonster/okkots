// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @title Testnet stand-in for a Chainlink equity price feed.
/// @notice Stores one round; `latestRoundData` replays it with fixed round
///         ids so the escrow's cost-basis capture can be driven deterministically.
contract MockAggregator is AggregatorV3Interface {
    int256 private _answer;
    uint8 private immutable _feedDecimals;
    uint64 private _updatedAt;
    uint80 private _roundId = 1;
    uint80 private _answeredInRound = 1;

    /// @param answer_ Initial feed answer (total-return price, 8 decimals for equity feeds).
    /// @param decimals_ Feed decimals.
    constructor(int256 answer_, uint8 decimals_) {
        _answer = answer_;
        _feedDecimals = decimals_;
        // casting to 'uint64' is safe because block.timestamp fits in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        _updatedAt = uint64(block.timestamp);
    }

    /// @notice Overwrites the reported answer.
    function setAnswer(int256 answer) external {
        _answer = answer;
    }

    /// @notice Overwrites `updatedAt` and `startedAt` of the reported round.
    function setUpdatedAt(uint64 updatedAt) external {
        _updatedAt = updatedAt;
    }

    /// @notice Overwrites the reported `roundId` and `answeredInRound`.
    /// @param roundId New round id.
    /// @param answeredInRound New answered-in-round id.
    function setRound(uint80 roundId, uint80 answeredInRound) external {
        _roundId = roundId;
        _answeredInRound = answeredInRound;
    }

    /// @notice Feed decimals as passed to the constructor.
    function decimals() external view returns (uint8) {
        return _feedDecimals;
    }

    /// @inheritdoc AggregatorV3Interface
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        return (_roundId, _answer, _updatedAt, _updatedAt, _answeredInRound);
    }
}
