// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Refund behaviour: the sender recovers the raw units once the gift
///         expires, the claim window closes exactly at expiry, and paused
///         deposits never block an expiry refund.
contract RefundTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;

    uint256 internal constant AMOUNT = 10e18;
    uint256 internal constant ALICE_MINT = 1000e18;
    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
        token.mint(alice, ALICE_MINT);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    /// @dev Default deposit: TIME gift unlocking `unlockOffset` seconds from
    ///      now, 48 h window.
    function _deposit(uint64 unlockOffset) internal returns (bytes32 giftId) {
        vm.prank(alice);
        giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
                token: address(token),
                amount: AMOUNT,
                platform: "x",
                handle: "whale",
                cardTheme: "neon",
                message: "gm",
                unlockTimestamp: uint64(block.timestamp + unlockOffset),
                expiryTimestamp: uint64(block.timestamp + 48 hours),
                unlockType: StonkGiftEscrow.UnlockType.TIME,
                milestoneHash: bytes32(0),
                maxCostBasisUSD: 0
            })
        );
    }

    /// @dev Signed authorization for `recipient` claiming `giftId`.
    function _auth(bytes32 giftId, address recipient) internal view returns (StonkGiftEscrow.ClaimAuth memory) {
        return StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: recipient, deadline: block.timestamp + 1 hours
        });
    }

    /// @dev EIP-712 signature by the trusted signer over `_auth`.
    function _sign(StonkGiftEscrow.ClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Expiry timestamp of a freshly deposited gift.
    function _expiryOf(bytes32 giftId) internal view returns (uint64) {
        return escrow.gifts(giftId).expiryTimestamp;
    }

    function test_refund_returnsSharesToSender() public {
        bytes32 giftId = _deposit(0);
        vm.warp(_expiryOf(giftId));

        vm.prank(alice);
        vm.expectEmit(true, true, false, false);
        emit StonkGiftEscrow.GiftRefunded(giftId, alice);
        escrow.refundExpiredGift(giftId);

        assertEq(token.balanceOf(alice), ALICE_MINT);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.REFUNDED));
    }

    function test_refund_revertsBeforeExpiry() public {
        bytes32 giftId = _deposit(0);

        vm.warp(_expiryOf(giftId) - 1);
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.NotYetExpired.selector);
        escrow.refundExpiredGift(giftId);
    }

    function test_refund_succeedsAtExpiry() public {
        bytes32 giftId = _deposit(0);

        vm.warp(_expiryOf(giftId));
        vm.prank(alice);
        escrow.refundExpiredGift(giftId);

        assertEq(token.balanceOf(alice), ALICE_MINT);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_claim_revertsAtExpiry() public {
        bytes32 giftId = _deposit(0);
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.warp(_expiryOf(giftId));
        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.claimGift(auth, signature);
    }

    function test_refund_revertsForNonSender() public {
        bytes32 giftId = _deposit(0);

        vm.warp(_expiryOf(giftId));
        vm.prank(bob);
        vm.expectRevert(StonkGiftErrors.NotSender.selector);
        escrow.refundExpiredGift(giftId);
    }

    function test_refund_revertsTwice() public {
        bytes32 giftId = _deposit(0);

        vm.warp(_expiryOf(giftId));
        vm.prank(alice);
        escrow.refundExpiredGift(giftId);

        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.GiftNotPending.selector);
        escrow.refundExpiredGift(giftId);
    }

    function test_refund_worksWhileDepositsPaused() public {
        bytes32 giftId = _deposit(0);
        escrow.pause();

        vm.warp(_expiryOf(giftId));
        vm.prank(alice);
        escrow.refundExpiredGift(giftId);

        assertEq(token.balanceOf(alice), ALICE_MINT);
        assertEq(token.balanceOf(address(escrow)), 0);
    }
}
