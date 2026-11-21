// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Refunding a pot contribution must release the contributor's
///         slot: the address leaves the bounded list, the pot total drops by
///         exactly the refunded stake, and every survivor keeps a live record.
contract PotSlotsTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    uint256 internal constant ALICE_AMOUNT = 10e18;
    uint256 internal constant BOB_AMOUNT = 5e18;
    uint256 internal constant CAROL_AMOUNT = 1e18;
    uint256 internal constant DUST = 1;
    uint256 internal constant MAX_SLOTS = 8;

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
    }

    /// @dev Default pot: "x"/"whale", `MILESTONE_HASH`, 48 h claim window.
    function _createPot() internal returns (bytes32 potId) {
        potId = escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours));
    }

    /// @dev `who` joins `potId` with `amount`, funded and approved here.
    function _join(address who, bytes32 potId, uint256 amount) internal {
        token.mint(who, amount);
        vm.prank(who);
        token.approve(address(escrow), type(uint256).max);
        vm.prank(who);
        escrow.contribute(potId, amount, 0);
    }

    function test_refund_freesSlot() public {
        bytes32 potId = _createPot();

        // eight wallets fill every slot with one-wei dust
        for (uint256 i; i < MAX_SLOTS; ++i) {
            _join(makeAddr(string.concat("dust", vm.toString(i))), potId, DUST);
        }

        // every one of them takes the refund
        for (uint256 i; i < MAX_SLOTS; ++i) {
            address who = makeAddr(string.concat("dust", vm.toString(i)));
            vm.prank(who);
            escrow.refundContribution(potId, who);
        }

        assertEq(escrow.potTotal(potId), 0);
        assertEq(token.balanceOf(address(escrow)), 0);

        // the ninth wallet fits once every refunded address left the list
        address ninth = makeAddr("ninth");
        token.mint(ninth, DUST);
        vm.prank(ninth);
        token.approve(address(escrow), type(uint256).max);
        vm.prank(ninth);
        escrow.contribute(potId, DUST, 0);

        assertEq(escrow.potTotal(potId), DUST);
        assertEq(escrow.contributions(potId, ninth).amount, DUST);
    }

    function test_refund_keepsOtherContributors() public {
        bytes32 potId = _createPot();
        _join(alice, potId, ALICE_AMOUNT);
        _join(bob, potId, BOB_AMOUNT);
        _join(carol, potId, CAROL_AMOUNT);

        // the middle refund must remove exactly bob from the list
        vm.prank(bob);
        escrow.refundContribution(potId, bob);

        // survivors keep live stakes; the total drops by exactly bob's
        assertEq(escrow.potTotal(potId), ALICE_AMOUNT + CAROL_AMOUNT);
        assertEq(escrow.contributions(potId, alice).amount, ALICE_AMOUNT);
        assertEq(escrow.contributions(potId, carol).amount, CAROL_AMOUNT);
        assertFalse(escrow.contributions(potId, alice).refunded);
        assertFalse(escrow.contributions(potId, carol).refunded);
        assertEq(token.balanceOf(address(escrow)), ALICE_AMOUNT + CAROL_AMOUNT);

        // bob's freed slot: six fresh wallets refill the list to exactly eight
        for (uint256 i; i < 6; ++i) {
            _join(makeAddr(string.concat("fresh", vm.toString(i))), potId, DUST);
        }
        assertEq(escrow.potTotal(potId), ALICE_AMOUNT + CAROL_AMOUNT + 6 * DUST);

        // a ninth distinct wallet cannot sneak into a survivor's slot
        address ninth = makeAddr("ninth");
        token.mint(ninth, DUST);
        vm.prank(ninth);
        token.approve(address(escrow), type(uint256).max);
        vm.prank(ninth);
        vm.expectRevert(StonkGiftErrors.PotFull.selector);
        escrow.contribute(potId, DUST, 0);

        // survivors can still pull their exact stakes after the prune
        vm.prank(alice);
        escrow.refundContribution(potId, alice);
        vm.prank(carol);
        escrow.refundContribution(potId, carol);
        assertEq(token.balanceOf(alice), ALICE_AMOUNT);
        assertEq(token.balanceOf(carol), CAROL_AMOUNT);
        assertEq(escrow.potTotal(potId), 6 * DUST);
    }
}
