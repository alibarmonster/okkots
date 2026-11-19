// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";

contract MockAggregatorTest is Test {
    function test_latestRoundData_returnsStoredTuple() public {
        MockAggregator feed = new MockAggregator(100e8, 8);
        feed.setUpdatedAt(123);
        (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound) =
            feed.latestRoundData();
        assertEq(uint256(roundId), 1);
        assertEq(answer, 100e8);
        assertEq(startedAt, 123);
        assertEq(updatedAt, 123);
        assertEq(uint256(answeredInRound), 1);
        assertEq(uint256(feed.decimals()), 8);
    }
}
