// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";

/// @notice Repeat contributions to one pot must blend into an amount-weighted
///         average cost basis instead of overwriting the recorded price, the
///         round timestamp must track the latest answer, and the blend must
///         stay panic-free on near-uint128 stakes.
contract PotBasisTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    /// @dev Default pot: "x"/"whale", `MILESTONE_HASH`, 48 h claim window.
    function _createPot() internal returns (bytes32 potId) {
        potId = escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours));
    }

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(1e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));

        // fund the near-uint128 stakes of the overflow regression too
        token.mint(alice, 2 * uint256(type(uint128).max));
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    function test_repeatContribution_averagesPrice() public {
        bytes32 potId = _createPot();

        // 100 units at $1
        vm.prank(alice);
        escrow.contribute(potId, 100, 0);
        // 300 more at $2
        feed.setAnswer(2e8);
        vm.prank(alice);
        escrow.contribute(potId, 300, 0);

        // (100 * $1 + 300 * $2) / 400 = $1.75
        assertEq(escrow.contributions(potId, alice).costBasisUSD, 1.75e8);
    }

    function test_repeatContribution_keepsLatestUpdatedAt() public {
        bytes32 potId = _createPot();

        vm.prank(alice);
        escrow.contribute(potId, 100, 0);

        // a fresh round lands an hour later; the record must follow it
        vm.warp(block.timestamp + 1 hours);
        uint64 latest = uint64(block.timestamp);
        feed.setUpdatedAt(latest);
        vm.prank(alice);
        escrow.contribute(potId, 100, 0);

        assertEq(escrow.contributions(potId, alice).priceUpdatedAt, latest);
    }

    function test_repeatContribution_noOverflowOnLargeBase() public {
        bytes32 potId = _createPot();

        // adversarial magnitudes: stakes near uint128 max and answers whose
        // naive product with the old stake would exceed uint256, so only a
        // full-width mulDiv blend can pass
        uint256 stake = uint256(type(uint128).max);
        int256 bigPrice = int256(1 << 130);
        feed.setAnswer(bigPrice);
        vm.prank(alice);
        escrow.contribute(potId, stake, 0);

        feed.setAnswer(2 * bigPrice);
        vm.prank(alice);
        escrow.contribute(potId, stake, 0);

        // equal stakes at $P and $2P average to $1.5P
        assertEq(escrow.contributions(potId, alice).costBasisUSD, uint256(3 * bigPrice / 2));
    }
}
