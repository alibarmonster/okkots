// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {HandleLib} from "../src/libraries/HandleLib.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Deposit behaviour: token custody, cost-basis capture, cap and
///         window validation, and id uniqueness for identical gifts.
contract DepositTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    uint256 internal constant AMOUNT = 10e18;

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        token.mint(alice, 1000e18);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    /// @dev Default params: TIME gift, claimable now, 48 h window.
    function _params() internal view returns (StonkGiftEscrow.DepositParams memory) {
        return StonkGiftEscrow.DepositParams({
            token: address(token),
            amount: AMOUNT,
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
    }

    function _deposit() internal returns (bytes32 giftId) {
        vm.prank(alice);
        giftId = escrow.depositGift(_params());
    }

    function test_deposit_movesExactBalanceDelta() public {
        uint256 escrowBefore = token.balanceOf(address(escrow));
        uint256 aliceBefore = token.balanceOf(alice);

        _deposit();

        assertEq(token.balanceOf(address(escrow)) - escrowBefore, AMOUNT);
        assertEq(aliceBefore - token.balanceOf(alice), AMOUNT);
    }

    function test_deposit_recordsCostBasisAndUpdatedAt() public {
        // fresh round: the oracle gate rejects untimestamped, stale and future answers
        vm.warp(1_700_000_001);
        feed.setUpdatedAt(1_700_000_000);
        bytes32 giftId = _deposit();

        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(gift.sender, alice);
        assertEq(gift.token, address(token));
        assertEq(gift.amount, AMOUNT);
        assertEq(gift.costBasisUSD, 100e8);
        assertEq(gift.priceUpdatedAt, 1_700_000_000);
        assertEq(gift.handleHash, HandleLib.hash("x", "whale"));
        assertEq(gift.milestoneHash, bytes32(0));
        assertEq(uint8(gift.unlockType), uint8(StonkGiftEscrow.UnlockType.TIME));
        assertEq(uint8(gift.status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
    }

    function test_deposit_revertsOnZeroAmount() public {
        StonkGiftEscrow.DepositParams memory p = _params();
        p.amount = 0;
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.AmountZero.selector);
        escrow.depositGift(p);
    }

    function test_deposit_revertsOnExpiryUnder24h() public {
        StonkGiftEscrow.DepositParams memory p = _params();
        p.expiryTimestamp = uint64(block.timestamp + 23 hours);
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.ExpiryTooSoon.selector);
        escrow.depositGift(p);
    }

    function test_deposit_revertsWhenUnlockAfterExpiry() public {
        StonkGiftEscrow.DepositParams memory p = _params();
        p.unlockTimestamp = p.expiryTimestamp + 1;
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.UnlockAfterExpiry.selector);
        escrow.depositGift(p);
    }

    function test_deposit_revertsOnLongMessage() public {
        StonkGiftEscrow.DepositParams memory p = _params();
        bytes memory long = new bytes(281);
        for (uint256 i; i < long.length; ++i) {
            long[i] = "a";
        }
        p.message = string(long);
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.MessageTooLong.selector);
        escrow.depositGift(p);
    }

    function test_deposit_revertsOnUnapprovedToken() public {
        StonkGiftEscrow.DepositParams memory p = _params();
        p.token = makeAddr("stranger");
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.TokenNotApproved.selector);
        escrow.depositGift(p);
    }

    function test_twoIdenticalDepositsGetDifferentIds() public {
        bytes32 first = _deposit();
        bytes32 second = _deposit();

        assertNotEq(first, second);
        assertEq(escrow.gifts(first).amount, AMOUNT);
        assertEq(escrow.gifts(second).amount, AMOUNT);
        assertEq(token.balanceOf(address(escrow)), 2 * AMOUNT);
    }

    function test_deposit_revertsWhenPriceMovedBeyondGuard() public {
        StonkGiftEscrow.DepositParams memory p = _params();
        p.maxCostBasisUSD = 90e8;
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.PriceMoved.selector);
        escrow.depositGift(p);
    }
}
