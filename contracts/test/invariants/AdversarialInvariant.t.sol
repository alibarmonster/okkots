// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../../src/mocks/MockAggregator.sol";
import {MockB20} from "../../src/mocks/MockB20.sol";
import {MockFeeOnTransferB20} from "../../src/mocks/MockFeeOnTransferB20.sol";
import {StonkGiftEscrow} from "../../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../../src/StonkGiftErrors.sol";
import {EscrowHandler} from "./EscrowHandler.sol";

/// @notice Adversarial regression suite for the security fixes: a bounded
///         handler fuzzes every escrow money path while three invariants
///         hold. Custody must cover all live liabilities with the
///         fee-on-transfer token pressing at the registry from outside,
///         a refunded pot slot must never block a fresh contributor, and
///         nothing may settle twice.
contract AdversarialInvariantTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal cleanToken;
    MockFeeOnTransferB20 internal feeToken;
    MockAggregator internal feed;
    EscrowHandler internal handler;

    uint256 internal constant ACTORS = 4;
    uint256 internal constant SLOTS = 8;
    uint256 internal constant SLOT_DUST = 1;
    uint256 internal constant ACTOR_FUNDS = 1e24;

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    address[] internal actors;
    address[9] internal slotWallets;

    function setUp() public {
        escrow = new StonkGiftEscrow();
        cleanToken = new MockB20("AAPLt", "AAPL", 18);
        feeToken = new MockFeeOnTransferB20("FEEt", "FEE", 100);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(cleanToken), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(0xA11CE));

        // bounded fuzz actors, funded on both tokens so the fee mock can
        // run deposits deeper the moment the registry ever admits it
        for (uint256 i; i < ACTORS; ++i) {
            address actor = makeAddr(string.concat("actor", vm.toString(i)));
            actors.push(actor);
            cleanToken.mint(actor, ACTOR_FUNDS);
            vm.prank(actor);
            cleanToken.approve(address(escrow), type(uint256).max);
            feeToken.mint(actor, ACTOR_FUNDS);
            vm.prank(actor);
            feeToken.approve(address(escrow), type(uint256).max);
            targetSender(actor);
        }

        // nine wallets for the acted-out slot-reuse scenario
        for (uint256 i; i <= SLOTS; ++i) {
            address wallet = makeAddr(string.concat("slot", vm.toString(i)));
            slotWallets[i] = wallet;
            cleanToken.mint(wallet, 1e18);
            vm.prank(wallet);
            cleanToken.approve(address(escrow), type(uint256).max);
        }

        handler = new EscrowHandler(escrow, cleanToken, feeToken, feed);

        targetContract(address(handler));
        bytes4[] memory actions = new bytes4[](16);
        actions[0] = EscrowHandler.depositGift.selector;
        actions[1] = EscrowHandler.createPot.selector;
        actions[2] = EscrowHandler.contribute.selector;
        actions[3] = EscrowHandler.refundContribution.selector;
        actions[4] = EscrowHandler.claimGift.selector;
        actions[5] = EscrowHandler.refundExpiredGift.selector;
        actions[6] = EscrowHandler.claimPot.selector;
        actions[7] = EscrowHandler.warp.selector;
        actions[8] = EscrowHandler.feeDeposit.selector;
        actions[9] = EscrowHandler.feeCreatePot.selector;
        actions[10] = EscrowHandler.proposeMilestone.selector;
        actions[11] = EscrowHandler.disputeMilestone.selector;
        actions[12] = EscrowHandler.finalizeMilestone.selector;
        actions[13] = EscrowHandler.claimResolvedPot.selector;
        actions[14] = EscrowHandler.rejectMilestone.selector;
        actions[15] = EscrowHandler.reclaimBond.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: actions}));
    }

    /// @notice Escrowed balance covers every live liability, and the
    ///         fee-on-transfer token never entered the registry.
    function invariant_escrowCoversLiabilitiesUnderFees() public view {
        uint256 pending;
        uint256 gifts = handler.giftCount();
        for (uint256 i; i < gifts; ++i) {
            StonkGiftEscrow.Gift memory g = escrow.gifts(handler.giftAt(i));
            if (g.status == StonkGiftEscrow.GiftStatus.PENDING) pending += g.amount;
        }

        uint256 pots;
        uint256 bonds;
        uint256 potCount = handler.potCount();
        for (uint256 i; i < potCount; ++i) {
            bytes32 potId = handler.potAt(i);
            if (!handler.potClaimed(potId)) {
                pots += escrow.potTotal(potId);
                // dispute bonds sit in the escrow outside pot.total until
                // an upheld claim folds them in or a rejection refunds them
                bonds += handler.potBond(potId);
            }
        }

        assertLe(pending + pots + bonds, cleanToken.balanceOf(address(escrow)), "escrow short of live liabilities");
        assertFalse(escrow.approvedToken(address(feeToken)).enabled, "fee token approved");
        assertFalse(handler.feeGiftAccepted(), "escrow accepted a fee-token gift");
        assertFalse(handler.feePotAccepted(), "escrow accepted a fee-token pot");
        assertEq(feeToken.balanceOf(address(escrow)), 0, "escrow holds fee tokens");
    }

    /// @notice A refunded contributor's slot is reusable, acted out end to
    ///         end: fill the bounded list, prove the ninth wallet is
    ///         rejected, refund one stake, then require the freed slot to
    ///         accept the ninth wallet. Leaves the pot empty afterwards.
    function invariant_refundedContributorsDoNotBlockJoin() public {
        vm.prank(actors[0]);
        bytes32 potId =
            escrow.createPot(address(cleanToken), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours));

        for (uint256 i; i < SLOTS; ++i) {
            vm.prank(slotWallets[i]);
            escrow.contribute(potId, SLOT_DUST, 0);
        }

        address ninth = slotWallets[SLOTS];
        vm.prank(ninth);
        try escrow.contribute(potId, SLOT_DUST, 0) {
            revert("ninth wallet joined a pot already at capacity");
        } catch (bytes memory reason) {
            assertEq(reason, abi.encodeWithSelector(StonkGiftErrors.PotFull.selector), "pot not full before refund");
        }

        vm.prank(slotWallets[0]);
        escrow.refundContribution(potId, slotWallets[0]);

        // the regression this suite exists for: the refunded slot must be
        // free, so the ninth wallet joins instead of hitting PotFull
        vm.prank(ninth);
        escrow.contribute(potId, SLOT_DUST, 0);

        // leave no live stakes so the next check starts from a clean pot
        for (uint256 i; i <= SLOTS; ++i) {
            if (escrow.contributions(potId, slotWallets[i]).amount > 0) {
                vm.prank(slotWallets[i]);
                escrow.refundContribution(potId, slotWallets[i]);
            }
        }
        assertEq(escrow.potTotal(potId), 0, "acted-out pot left with live stakes");
    }

    /// @notice Nothing settles twice: every tracked gift and pot has at
    ///         most one successful settlement, and a settled gift never
    ///         changes status again.
    function invariant_noGiftDoubleSettles() public view {
        uint256 gifts = handler.giftCount();
        for (uint256 i; i < gifts; ++i) {
            bytes32 giftId = handler.giftAt(i);
            assertLe(handler.giftSettleCount(giftId), 1, "gift settled twice");
            uint8 settledAs = handler.giftSettleStatus(giftId);
            if (settledAs != 0) {
                assertEq(uint8(escrow.gifts(giftId).status), settledAs, "settled gift changed status");
            }
        }

        uint256 potCount = handler.potCount();
        for (uint256 i; i < potCount; ++i) {
            bytes32 potId = handler.potAt(i);
            assertLe(handler.potSettleCount(potId), 1, "pot settled twice");
        }
    }
}
