// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotsFixtures} from "./Pots.t.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Optimistic pot milestones: a permissionless proposal with a proof
///         link, a 30-minute dispute window for live contributors staking a
///         1% bond, an unsigned payout once the window closes undisputed,
///         and the trusted signer as the arbiter of disputed cases — bond
///         forfeited on an upheld claim, refunded on a rejection.
contract PotMilestoneTest is PotsFixtures {
    string internal constant PROOF = "ipfs://clip-of-the-boss-kill";

    /// @dev Funded pot with alice (10) and bob (5) in it.
    function _fundedPot() internal returns (bytes32 potId) {
        potId = _createPot();
        _contribute(alice, potId, ALICE_AMOUNT);
        _contribute(bob, potId, BOB_AMOUNT);
    }

    function _rejectionAuth(bytes32 potId) internal view returns (StonkGiftEscrow.PotRejectionAuth memory) {
        return StonkGiftEscrow.PotRejectionAuth({
            potId: potId, milestoneHash: MILESTONE_HASH, deadline: block.timestamp + 1 hours
        });
    }

    function _signRejectionWith(uint256 pk, StonkGiftEscrow.PotRejectionAuth memory auth)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, escrow.hashPotRejectionAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    function test_proposeFinalizeClaim_paysWithoutSignature() public {
        bytes32 potId = _fundedPot();
        uint256 total = ALICE_AMOUNT + BOB_AMOUNT;

        // anyone may propose; the recipient and proof freeze at proposal time
        vm.prank(dave);
        vm.expectEmit(true, true, false, false);
        emit StonkGiftEscrow.PotMilestoneProposed(
            potId, dave, streamer, PROOF, uint64(block.timestamp + 30 minutes)
        );
        escrow.proposePotMilestone(potId, streamer, PROOF);
        assertEq(escrow.potMilestone(potId).recipient, streamer);
        assertEq(escrow.potMilestone(potId).proofURI, PROOF);

        // the unsigned path stays shut until the window closed and finalized
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.claimResolvedPot(potId);

        vm.warp(block.timestamp + 30 minutes);
        escrow.finalizePotMilestone(potId);
        assertEq(uint8(escrow.potMilestone(potId).stage), uint8(StonkGiftEscrow.MilestoneStage.RESOLVED));

        vm.prank(relayer);
        escrow.claimResolvedPot(potId);

        assertEq(token.balanceOf(streamer), total);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(nft.ownerOf(0), streamer);
        assertEq(nft.giftIdOf(0), potId);

        // settled exactly once, on either path
        vm.expectRevert(StonkGiftErrors.PotNotPending.selector);
        escrow.claimResolvedPot(potId);
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, streamer);
        bytes memory signature = _sign(auth);
        vm.expectRevert(StonkGiftErrors.PotNotPending.selector);
        escrow.claimPot(potId, auth, signature);
    }

    function test_finalize_windowBoundary() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);

        // one second before the deadline the window is still open
        vm.warp(block.timestamp + 30 minutes - 1);
        vm.expectRevert(StonkGiftErrors.ChallengeWindowOpen.selector);
        escrow.finalizePotMilestone(potId);

        vm.warp(block.timestamp + 1);
        escrow.finalizePotMilestone(potId);

        // finalizing twice finds no PROPOSED stage anymore
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.finalizePotMilestone(potId);
    }

    function test_dispute_onlyLiveContributors() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);

        // dave has no stake in the pot
        vm.prank(dave);
        vm.expectRevert(StonkGiftErrors.NotParticipant.selector);
        escrow.disputePotMilestone(potId);

        // a refunded contributor is no longer live either
        vm.prank(alice);
        escrow.refundContribution(potId, alice);
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.NotParticipant.selector);
        escrow.disputePotMilestone(potId);

        // bob still is
        vm.prank(bob);
        escrow.disputePotMilestone(potId);
        assertEq(uint8(escrow.potMilestone(potId).stage), uint8(StonkGiftEscrow.MilestoneStage.DISPUTED));
    }

    function test_dispute_revertsAfterWindow() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);

        vm.warp(block.timestamp + 30 minutes);
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.ChallengeWindowClosed.selector);
        escrow.disputePotMilestone(potId);
    }

    function test_dispute_upheldClaim_foldsBondIntoPayout() public {
        bytes32 potId = _fundedPot();
        uint256 total = ALICE_AMOUNT + BOB_AMOUNT;
        uint256 bond = total / 100;

        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        vm.prank(alice);
        escrow.disputePotMilestone(potId);

        // the bond moved out of alice's pocket into the escrow
        assertEq(token.balanceOf(alice), MINT_PER_ACCOUNT - ALICE_AMOUNT - bond);
        assertEq(escrow.potMilestone(potId).bond, bond);

        // the signer upholds the milestone: alice's bond joins the payout
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, streamer);
        escrow.claimPot(potId, auth, _sign(auth));

        assertEq(token.balanceOf(streamer), total + bond);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(escrow.potMilestone(potId).bond, 0);
    }

    function test_rejection_refundsWhistleblowerAndLeavesRefundsOpen() public {
        bytes32 potId = _fundedPot();
        uint256 bond = (ALICE_AMOUNT + BOB_AMOUNT) / 100;

        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        vm.prank(alice);
        escrow.disputePotMilestone(potId);

        StonkGiftEscrow.PotRejectionAuth memory auth = _rejectionAuth(potId);
        vm.expectEmit(true, true, false, false);
        emit StonkGiftEscrow.PotMilestoneRejected(potId, alice, bond);
        escrow.rejectPotMilestone(potId, auth, _signRejectionWith(SIGNER_PK, auth));

        // the correct dispute costs the whistleblower nothing
        assertEq(token.balanceOf(alice), MINT_PER_ACCOUNT - ALICE_AMOUNT);
        assertEq(uint8(escrow.potMilestone(potId).stage), uint8(StonkGiftEscrow.MilestoneStage.REJECTED));

        // no payout path remains: unsigned claims and re-proposals are shut
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.claimResolvedPot(potId);
        vm.prank(dave);
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.proposePotMilestone(potId, streamer, PROOF);

        // contributors simply take their own stakes back
        vm.prank(alice);
        escrow.refundContribution(potId, alice);
        vm.prank(bob);
        escrow.refundContribution(potId, bob);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(token.balanceOf(alice), MINT_PER_ACCOUNT);
    }

    function test_rejection_revertsForNonSigner() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        vm.prank(alice);
        escrow.disputePotMilestone(potId);

        StonkGiftEscrow.PotRejectionAuth memory auth = _rejectionAuth(potId);
        bytes memory badSignature = _signRejectionWith(0xBAD, auth);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.rejectPotMilestone(potId, auth, badSignature);
    }

    function test_disputedPot_neverFinalizesNorPaysUnsigned() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        vm.prank(alice);
        escrow.disputePotMilestone(potId);

        // however much time passes, a disputed proposal cannot finalize
        vm.warp(block.timestamp + 7 days);
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.finalizePotMilestone(potId);
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.claimResolvedPot(potId);
    }

    function test_dustContributor_paysFullProportionalBond() public {
        bytes32 potId = _fundedPot();
        // dave joins with dust: his stake is tiny, his dispute is not cheap
        _contribute(dave, potId, 1);

        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        uint256 bond = (ALICE_AMOUNT + BOB_AMOUNT + 1) / 100;

        vm.prank(dave);
        escrow.disputePotMilestone(potId);
        assertEq(token.balanceOf(dave), MINT_PER_ACCOUNT - 1 - bond);
        assertEq(escrow.potMilestone(potId).bond, bond);
    }

    function test_propose_guards() public {
        bytes32 potId = _fundedPot();

        vm.expectRevert(StonkGiftErrors.RecipientZero.selector);
        escrow.proposePotMilestone(potId, address(0), PROOF);

        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        vm.prank(dave);
        vm.expectRevert(StonkGiftErrors.MilestoneStageInvalid.selector);
        escrow.proposePotMilestone(potId, streamer, PROOF);

        // an expired pot cannot be proposed at all
        bytes32 stale = _fundedPot();
        vm.warp(block.timestamp + 48 hours);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.proposePotMilestone(stale, streamer, PROOF);
    }

    function test_expiredDispute_bondReclaimableWithoutSigner() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);
        vm.prank(alice);
        escrow.disputePotMilestone(potId);

        // before expiry only the signer can move the bond
        vm.expectRevert(StonkGiftErrors.NotYetExpired.selector);
        escrow.reclaimExpiredDisputeBond(potId);

        // signer inactivity past expiry cannot confiscate the stake
        vm.warp(block.timestamp + 48 hours);
        escrow.reclaimExpiredDisputeBond(potId);
        assertEq(token.balanceOf(alice), MINT_PER_ACCOUNT - ALICE_AMOUNT);
        assertEq(escrow.potMilestone(potId).bond, 0);

        // the pot itself still refunds per contributor, down to zero
        vm.prank(alice);
        escrow.refundContribution(potId, alice);
        vm.prank(bob);
        escrow.refundContribution(potId, bob);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_resolvedButExpiredPot_refundsInstead() public {
        bytes32 potId = _fundedPot();
        vm.prank(dave);
        escrow.proposePotMilestone(potId, streamer, PROOF);

        // the window closes after expiry: resolution alone cannot pay out
        vm.warp(block.timestamp + 48 hours);
        escrow.finalizePotMilestone(potId);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.claimResolvedPot(potId);

        vm.prank(alice);
        escrow.refundContribution(potId, alice);
        assertEq(token.balanceOf(alice), MINT_PER_ACCOUNT);
    }
}
