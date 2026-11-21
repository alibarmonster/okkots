// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockFeeOnTransferB20} from "../src/mocks/MockFeeOnTransferB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Payouts settle only when the recipient receives the full
///         recorded amount: a token that skims a fee on outgoing transfers
///         reverts the claim and leaves the gift or pot PENDING.
contract PayoutDeltaTest is Test {
    StonkGiftEscrow internal escrow;
    MockFeeOnTransferB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;

    uint256 internal constant AMOUNT = 10e18;
    uint256 internal constant FEE_BPS = 100; // 1%
    uint256 internal constant FEE = AMOUNT * FEE_BPS / 10_000;
    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockFeeOnTransferB20("AAPLt", "AAPL", FEE_BPS);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
        token.mint(alice, 1000e18);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    /// @dev Default deposit: MILESTONE gift of `AMOUNT`, 48 h claim window.
    function _deposit() internal returns (bytes32 giftId) {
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
                milestoneHash: MILESTONE_HASH,
                maxCostBasisUSD: 0
            })
        );
    }

    /// @dev Milestone authorization for `recipient` attesting
    ///      `MILESTONE_HASH`; a pot id rides in the `giftId` field.
    function _auth(bytes32 id, address recipient) internal view returns (StonkGiftEscrow.MilestoneClaimAuth memory) {
        return StonkGiftEscrow.MilestoneClaimAuth({
            giftId: id,
            handleHash: HANDLE_HASH,
            recipient: recipient,
            milestoneHash: MILESTONE_HASH,
            deadline: block.timestamp + 1 hours
        });
    }

    /// @dev Trusted-signer EIP-712 signature over `_auth`.
    function _sign(StonkGiftEscrow.MilestoneClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashMilestoneClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    function test_claim_revertsOnOutgoingFee() public {
        bytes32 giftId = _deposit();
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        // the fee token delivers 99% of the payout; the claim must revert
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TransferNotExact.selector, AMOUNT - FEE, AMOUNT));
        escrow.claimMilestoneGift(auth, signature);

        // the revert rolled the settlement back: gift still PENDING, funds still escrowed
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
        assertEq(token.balanceOf(bob), 0);
        assertEq(token.balanceOf(address(escrow)), AMOUNT);
    }

    function test_potClaim_revertsOnOutgoingFee() public {
        vm.prank(alice);
        bytes32 potId =
            escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours));
        vm.prank(alice);
        escrow.contribute(potId, AMOUNT, 0);

        StonkGiftEscrow.MilestoneClaimAuth memory auth = _auth(potId, bob);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TransferNotExact.selector, AMOUNT - FEE, AMOUNT));
        escrow.claimPot(potId, auth, signature);

        // the pot was never marked CLAIMED: the retry fails on the fee
        // again instead of PotNotPending
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TransferNotExact.selector, AMOUNT - FEE, AMOUNT));
        escrow.claimPot(potId, auth, signature);

        // still PENDING and fully escrowed for the contributor
        assertEq(escrow.potTotal(potId), AMOUNT);
        assertEq(escrow.contributions(potId, alice).amount, AMOUNT);
        assertEq(token.balanceOf(bob), 0);
        assertEq(token.balanceOf(address(escrow)), AMOUNT);
    }
}
