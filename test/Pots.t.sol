// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";

/// @notice Shared pot fixtures: the escrow with its wired receipt NFT, an
///         approved B20 with a live mock feed, four funded contributors and
///         the trusted signer's key. Both the behaviour suite and the pot
///         event suite build on it, so neither repeats the deployment.
abstract contract PotsFixtures is Test {
    StonkGiftEscrow internal escrow;
    StonkGiftNFT internal nft;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");
    address internal streamer = makeAddr("streamer");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    uint256 internal constant ALICE_AMOUNT = 10e18;
    uint256 internal constant BOB_AMOUNT = 5e18;
    uint256 internal constant CAROL_AMOUNT = 1e18;
    uint256 internal constant MINT_PER_ACCOUNT = 1000e18;

    function setUp() public {
        escrow = new StonkGiftEscrow();
        nft = new StonkGiftNFT(address(escrow));
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));

        address[4] memory fundees = [alice, bob, carol, dave];
        for (uint256 i; i < fundees.length; ++i) {
            token.mint(fundees[i], MINT_PER_ACCOUNT);
            vm.prank(fundees[i]);
            token.approve(address(escrow), type(uint256).max);
        }
    }

    /// @dev Default pot: "x"/"whale", `MILESTONE_HASH`, 48 h claim window.
    function _createPot() internal returns (bytes32 potId) {
        potId = escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours));
    }

    /// @dev `who` contributes `amount` at the mock feed price.
    function _contribute(address who, bytes32 potId, uint256 amount) internal {
        vm.prank(who);
        escrow.contribute(potId, amount, 0);
    }

    /// @dev Pot authorization for `recipient`; the pot id rides in the
    ///      `giftId` field of the milestone digest, live for the next hour.
    function _potAuth(bytes32 potId, address recipient)
        internal
        view
        returns (StonkGiftEscrow.MilestoneClaimAuth memory)
    {
        return StonkGiftEscrow.MilestoneClaimAuth({
            giftId: potId,
            handleHash: HANDLE_HASH,
            recipient: recipient,
            milestoneHash: MILESTONE_HASH,
            deadline: block.timestamp + 1 hours
        });
    }

    /// @dev Trusted-signer EIP-712 signature over `_potAuth`.
    function _sign(StonkGiftEscrow.MilestoneClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashMilestoneClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }
}

/// @notice Shared milestone-pot behaviour: per-contributor records that sum
///         exactly, one payout, one receipt for the whole pot, a bounded
///         contributor list, and refunds that touch only the caller's stake.
contract PotsTest is PotsFixtures {
    function test_threeContributors_sumExactly() public {
        bytes32 potId = _createPot();
        _contribute(alice, potId, ALICE_AMOUNT);
        _contribute(bob, potId, BOB_AMOUNT);
        _contribute(carol, potId, CAROL_AMOUNT);

        uint256 total = ALICE_AMOUNT + BOB_AMOUNT + CAROL_AMOUNT;
        assertEq(escrow.potTotal(potId), total);
        assertEq(escrow.contributions(potId, alice).amount, ALICE_AMOUNT);
        assertEq(escrow.contributions(potId, bob).amount, BOB_AMOUNT);
        assertEq(escrow.contributions(potId, carol).amount, CAROL_AMOUNT);
        assertEq(token.balanceOf(address(escrow)), total);
    }

    function test_claimPot_paysOnceAndMintsOneNft() public {
        bytes32 potId = _createPot();
        _contribute(alice, potId, ALICE_AMOUNT);
        _contribute(bob, potId, BOB_AMOUNT);
        _contribute(carol, potId, CAROL_AMOUNT);

        // five more wallets fill the eight-slot contributor list
        for (uint256 i; i < 5; ++i) {
            address extra = makeAddr(string.concat("extra", vm.toString(i)));
            token.mint(extra, 1e18);
            vm.prank(extra);
            token.approve(address(escrow), type(uint256).max);
            _contribute(extra, potId, 1e18);
        }

        // the ninth distinct contributor no longer fits
        address ninth = makeAddr("ninth");
        token.mint(ninth, 1e18);
        vm.prank(ninth);
        token.approve(address(escrow), type(uint256).max);
        vm.prank(ninth);
        vm.expectRevert(StonkGiftErrors.PotFull.selector);
        escrow.contribute(potId, 1e18, 0);

        uint256 payout = ALICE_AMOUNT + BOB_AMOUNT + CAROL_AMOUNT + 5e18;
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, streamer);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        escrow.claimPot(potId, auth, signature);

        assertEq(token.balanceOf(streamer), payout);
        assertEq(token.balanceOf(address(escrow)), 0);
        // one receipt for the whole pot, not one per contributor
        assertEq(nft.balanceOf(streamer), 1);
        assertEq(nft.ownerOf(0), streamer);
        assertEq(nft.giftIdOf(0), potId);

        // a second claim finds the pot already settled
        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.PotNotPending.selector);
        escrow.claimPot(potId, auth, signature);
    }

    function test_refundContribution_refundsOwnShareOnly() public {
        bytes32 potId = _createPot();
        _contribute(alice, potId, ALICE_AMOUNT);
        _contribute(bob, potId, BOB_AMOUNT);

        vm.prank(alice);
        escrow.refundContribution(potId, alice);

        assertEq(token.balanceOf(alice), MINT_PER_ACCOUNT);
        assertEq(escrow.contributions(potId, alice).amount, 0);
        assertTrue(escrow.contributions(potId, alice).refunded);
        // bob's stake stays in the pot
        assertEq(escrow.potTotal(potId), BOB_AMOUNT);
        assertEq(token.balanceOf(address(escrow)), BOB_AMOUNT);
        assertEq(token.balanceOf(bob), MINT_PER_ACCOUNT - BOB_AMOUNT);

        // the zeroed record cannot be refunded twice
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.NotContributor.selector);
        escrow.refundContribution(potId, alice);
    }

    function test_refundContribution_revertsForNonContributor() public {
        bytes32 potId = _createPot();
        _contribute(alice, potId, ALICE_AMOUNT);

        vm.prank(dave);
        vm.expectRevert(StonkGiftErrors.NotContributor.selector);
        escrow.refundContribution(potId, dave);
    }

    function test_claimPot_revertsAfterExpiry() public {
        uint64 expiry = uint64(block.timestamp + 48 hours);
        bytes32 potId = escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, expiry);
        _contribute(alice, potId, ALICE_AMOUNT);

        vm.warp(expiry);
        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, streamer);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.claimPot(potId, auth, signature);
    }
}
