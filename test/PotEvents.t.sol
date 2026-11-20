// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotsFixtures} from "./Pots.t.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";

/// @notice The pot lifecycle as four observable events: creation, each
///         contribution, per-contributor refunds and the single claim. The
///         indexer consumes exactly these, so the amounts they carry must
///         mirror contract storage.
contract PotEventsTest is PotsFixtures {
    /// @dev Mirrors the escrow's private pot-id tag so tests can precompute
    ///      the id `createPot` returns for a creator's next nonce.
    bytes32 internal constant POT_ID_TAG = keccak256("StonkGiftPot");

    function test_potLifecycle_emitsFourEvents() public {
        uint64 expiry = uint64(block.timestamp + 48 hours);
        bytes32 expectedPotId = _expectedPotId(alice, escrow.potNonce(alice));

        // costBasisUSD is zero: an empty pot's weighted basis is zero too
        vm.prank(alice);
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.PotCreated(expectedPotId, address(token), HANDLE_HASH, MILESTONE_HASH, expiry, 0);
        bytes32 potId = escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, expiry);
        assertEq(potId, expectedPotId);

        // primes alice's stake; its own emission is covered by the state test
        _contribute(alice, potId, ALICE_AMOUNT);
        StonkGiftEscrow.Contribution memory prior = escrow.contributions(potId, alice);

        vm.expectEmit(true, true, false, true);
        emit StonkGiftEscrow.PotContributed(
            potId, bob, BOB_AMOUNT, prior.costBasisUSD, prior.priceUpdatedAt, ALICE_AMOUNT + BOB_AMOUNT
        );
        _contribute(bob, potId, BOB_AMOUNT);

        vm.prank(alice);
        vm.expectEmit(true, true, false, true);
        emit StonkGiftEscrow.PotContributionRefunded(potId, alice, ALICE_AMOUNT);
        escrow.refundContribution(potId, alice);

        // nftTokenId 0: this fresh NFT instance has minted no receipt yet
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, streamer);
        bytes memory signature = _sign(auth);
        vm.prank(relayer);
        vm.expectEmit(true, true, false, true);
        emit StonkGiftEscrow.PotClaimed(potId, streamer, 0, BOB_AMOUNT);
        escrow.claimPot(potId, auth, signature);

        // the refunded stake never reached the payout
        assertEq(token.balanceOf(streamer), BOB_AMOUNT);
    }

    function test_potEvent_amountsMatchState() public {
        bytes32 potId = _createPot();
        _contribute(alice, potId, ALICE_AMOUNT);
        StonkGiftEscrow.Contribution memory prior = escrow.contributions(potId, alice);

        // expected amounts come from live state, not literals
        uint256 bobAmount = 3e18;
        uint256 totalAfterBob = escrow.potTotal(potId) + bobAmount;
        vm.expectEmit(true, true, false, true);
        emit StonkGiftEscrow.PotContributed(
            potId, bob, bobAmount, prior.costBasisUSD, prior.priceUpdatedAt, totalAfterBob
        );
        _contribute(bob, potId, bobAmount);
        assertEq(escrow.potTotal(potId), totalAfterBob);
        assertEq(escrow.contributions(potId, bob).amount, bobAmount);

        // the refund event moves exactly the recorded stake out of the total
        uint256 refundAmount = escrow.contributions(potId, bob).amount;
        uint256 totalAfterRefund = escrow.potTotal(potId) - refundAmount;
        vm.prank(bob);
        vm.expectEmit(true, true, false, true);
        emit StonkGiftEscrow.PotContributionRefunded(potId, bob, refundAmount);
        escrow.refundContribution(potId, bob);
        assertEq(escrow.potTotal(potId), totalAfterRefund);

        // the claim event pays exactly the pot total recorded before the flip
        uint256 payout = escrow.potTotal(potId);
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, streamer);
        bytes memory signature = _sign(auth);
        vm.prank(relayer);
        vm.expectEmit(true, true, false, true);
        emit StonkGiftEscrow.PotClaimed(potId, streamer, 0, payout);
        escrow.claimPot(potId, auth, signature);
        assertEq(token.balanceOf(streamer), payout);
        // receipt id 0 belongs to this pot's claim
        assertEq(nft.giftIdOf(0), potId);
    }

    /// @dev Pot id the escrow returns for `creator`'s `nonce`-th pot;
    ///      mirrors the tagged hash inside `createPot`.
    function _expectedPotId(address creator, uint256 nonce) internal view returns (bytes32) {
        return keccak256(abi.encode(POT_ID_TAG, address(escrow), block.chainid, creator, nonce));
    }
}
