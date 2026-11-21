// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Oracle gate: a feed answer must be positive, timestamped, no
///         older than `maxPriceAge`, not from the future, and from a
///         completed round before it reaches storage; a registered feed
///         must report 8-decimal answers.
contract OracleTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        token.mint(alice, 1000e18);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    /// @dev Deposits with default params: TIME gift, claimable now, 48 h
    ///      window, no slippage guard, so only the feed checks can fail.
    function _deposit() internal returns (bytes32 giftId) {
        StonkGiftEscrow.DepositParams memory p = StonkGiftEscrow.DepositParams({
            token: address(token),
            amount: 10e18,
            platform: "x",
            handle: "whale",
            cardTheme: "neon",
            message: "gm",
            unlockTimestamp: uint64(block.timestamp),
            expiryTimestamp: uint64(block.timestamp + 48 hours),
            unlockType: StonkGiftEscrow.UnlockType.TIME,
            milestoneHash: bytes32(0),
            maxCostBasisUSD: 0
        });
        vm.prank(alice);
        giftId = escrow.depositGift(p);
    }

    function test_revertsOnNegativeAnswer() public {
        feed.setAnswer(-1);
        vm.expectRevert(StonkGiftErrors.InvalidPrice.selector);
        _deposit();
    }

    function test_revertsOnZeroAnswer() public {
        feed.setAnswer(0);
        vm.expectRevert(StonkGiftErrors.InvalidPrice.selector);
        _deposit();
    }

    function test_revertsOnZeroUpdatedAt() public {
        feed.setUpdatedAt(0);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.StalePrice.selector, 0));
        _deposit();
    }

    function test_revertsWhenOlderThanMaxAge() public {
        uint64 updated = uint64(block.timestamp);
        vm.warp(updated + 24 hours + 1);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.StalePrice.selector, updated));
        _deposit();
    }

    function test_revertsOnFutureUpdatedAt() public {
        uint64 future = uint64(block.timestamp + 60);
        feed.setUpdatedAt(future);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.FuturePrice.selector, future));
        _deposit();
    }

    function test_revertsWhenRoundIncomplete() public {
        feed.setRound(2, 1);
        vm.expectRevert(StonkGiftErrors.IncompleteRound.selector);
        _deposit();
    }

    function test_setFeed_revertsOnNonEightDecimals() public {
        MockAggregator stranger = new MockAggregator(100e8, 18);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.FeedDecimalsUnsupported.selector, 18));
        escrow.setFeed(address(token), address(stranger));
    }

    function test_setMaxPriceAge_widensFreshnessWindow() public {
        escrow.setMaxPriceAge(48 hours);
        assertEq(escrow.maxPriceAge(), 48 hours);

        uint64 updated = uint64(block.timestamp);
        vm.warp(updated + 24 hours + 1);
        bytes32 giftId = _deposit();
        assertEq(escrow.gifts(giftId).priceUpdatedAt, updated);
    }

    function test_setMaxPriceAge_onlyOwner() public {
        vm.prank(makeAddr("rando"));
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setMaxPriceAge(48 hours);
    }
}
