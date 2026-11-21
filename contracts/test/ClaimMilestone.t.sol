// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Milestone-claim behaviour: payout only when the trusted signer
///         attests the exact milestone hash bound to the deposited gift.
contract ClaimMilestoneTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;

    uint256 internal constant AMOUNT = 10e18;
    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
        token.mint(alice, 1000e18);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    /// @dev Default deposit: MILESTONE gift bound to `milestoneHash`,
    ///      48 h claim window.
    function _depositMilestone(bytes32 milestoneHash) internal returns (bytes32 giftId) {
        vm.prank(alice);
        giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
                token: address(token),
                amount: AMOUNT,
                platform: "x",
                handle: "whale",
                cardTheme: "neon",
                message: "gm",
                unlockTimestamp: uint64(block.timestamp),
                expiryTimestamp: uint64(block.timestamp + 48 hours),
                unlockType: StonkGiftEscrow.UnlockType.MILESTONE,
                milestoneHash: milestoneHash,
                maxCostBasisUSD: 0
            })
        );
    }

    /// @dev Milestone authorization for `recipient` attesting `milestoneHash`.
    function _auth(bytes32 giftId, address recipient, bytes32 milestoneHash)
        internal
        view
        returns (StonkGiftEscrow.MilestoneClaimAuth memory)
    {
        return StonkGiftEscrow.MilestoneClaimAuth({
            giftId: giftId,
            handleHash: HANDLE_HASH,
            recipient: recipient,
            milestoneHash: milestoneHash,
            deadline: block.timestamp + 1 hours
        });
    }

    /// @dev EIP-712 signature by the trusted signer over `_auth`.
    function _sign(StonkGiftEscrow.MilestoneClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashMilestoneClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    function test_milestoneClaim_succeedsWhenHashMatches() public {
        bytes32 giftId = _depositMilestone(MILESTONE_HASH);
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(giftId, bob, MILESTONE_HASH);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectEmit(true, true, false, false);
        emit StonkGiftEscrow.GiftClaimed(giftId, bob, 0);
        escrow.claimMilestoneGift(auth, signature);

        assertEq(token.balanceOf(bob), AMOUNT);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
    }

    function test_milestoneClaim_revertsOnWrongMilestoneHash() public {
        bytes32 giftId = _depositMilestone(MILESTONE_HASH);

        // genuine trusted-signer signature, but over another milestone
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(giftId, bob, bytes32("other"));
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.claimMilestoneGift(auth, signature);
    }

    function test_milestoneClaim_revertsOnTimeGift() public {
        vm.prank(alice);
        bytes32 giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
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
            })
        );
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(giftId, bob, bytes32(0));
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.TooEarly.selector);
        escrow.claimMilestoneGift(auth, signature);
    }

    function test_milestoneClaim_revertsAfterExpiry() public {
        bytes32 giftId = _depositMilestone(MILESTONE_HASH);
        uint64 expiry = escrow.gifts(giftId).expiryTimestamp;

        vm.warp(expiry);
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(giftId, bob, MILESTONE_HASH);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.claimMilestoneGift(auth, signature);
    }

    /// @dev Global constraint binds the policy gate to every payout, so the
    ///      milestone path is pinned the same way the TIME path is.
    function test_milestoneClaim_revertsWhenRecipientBlockedByPolicy() public {
        bytes32 policyId = bytes32("pol");
        // configure the policy before registering it: registration now
        // requires the token to know the id
        token.setPolicy(policyId, bob, false);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);

        bytes32 giftId = _depositMilestone(MILESTONE_HASH);
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(giftId, bob, MILESTONE_HASH);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.RecipientNotAuthorized.selector, bob));
        escrow.claimMilestoneGift(auth, signature);
    }
}
