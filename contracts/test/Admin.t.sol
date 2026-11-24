// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Admin surface: pausing freezes deposits without trapping funds,
///         the trusted signer rotates under owner control, and every admin
///         entry point rejects non-owners with the system's `NotOwner`.
contract AdminTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;
    uint256 internal constant NEW_SIGNER_PK = 0xBEEF;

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

    /// @dev Default deposit: TIME gift unlocked now, 48 h window.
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

    /// @dev EIP-712 signature by `pk` over `_auth`.
    function _signWith(uint256 pk, StonkGiftEscrow.ClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, escrow.hashClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Expiry timestamp of a freshly deposited gift.
    function _expiryOf(bytes32 giftId) internal view returns (uint64) {
        return escrow.gifts(giftId).expiryTimestamp;
    }

    function test_pause_blocksDeposit() public {
        escrow.pause();
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.DepositsPaused.selector);
        escrow.depositGift(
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

        // unpause reopens deposits; the reverted attempt consumed no nonce
        escrow.unpause();
        vm.prank(alice);
        escrow.depositGift(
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
        assertEq(escrow.depositNonce(alice), 1);
    }

    function test_pause_allowsClaimAndRefund() public {
        bytes32 first = _deposit();
        bytes32 second = _deposit();
        escrow.pause();

        // claim still pays while deposits are paused
        StonkGiftEscrow.ClaimAuth memory auth = _auth(first, bob);
        bytes memory signature = _signWith(SIGNER_PK, auth);
        vm.prank(relayer);
        escrow.claimGift(auth, signature);
        assertEq(token.balanceOf(bob), AMOUNT);

        // refund still returns funds at expiry while deposits are paused
        vm.warp(_expiryOf(second));
        vm.prank(alice);
        escrow.refundExpiredGift(second);

        assertEq(token.balanceOf(alice), ALICE_MINT - AMOUNT);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_setTrustedSigner_rotatesSignatures() public {
        bytes32 first = _deposit();
        bytes32 second = _deposit();

        address newSigner = vm.addr(NEW_SIGNER_PK);
        vm.expectEmit(true, false, false, false);
        emit StonkGiftEscrow.TrustedSignerQueued(newSigner, uint64(block.timestamp + 1 days));
        escrow.setTrustedSigner(newSigner);
        assertEq(escrow.pendingSigner(), newSigner);
        // the queue does not rotate anything by itself
        assertEq(escrow.trustedSigner(), vm.addr(SIGNER_PK));

        // during the public delay the current signer still authorizes claims
        StonkGiftEscrow.ClaimAuth memory firstAuth = _auth(first, bob);
        vm.prank(relayer);
        escrow.claimGift(firstAuth, _signWith(SIGNER_PK, firstAuth));

        // applying early reverts; after the delay anyone may apply
        vm.expectRevert(StonkGiftErrors.SignerChangeTooEarly.selector);
        escrow.applyTrustedSigner();
        vm.warp(block.timestamp + 1 days);
        vm.expectEmit(true, false, false, false);
        emit StonkGiftEscrow.TrustedSignerChanged(newSigner);
        vm.prank(relayer);
        escrow.applyTrustedSigner();
        assertEq(escrow.trustedSigner(), newSigner);
        assertEq(escrow.pendingSigner(), address(0));

        // the old signer's authorization dies with the rotation
        StonkGiftEscrow.ClaimAuth memory auth = _auth(second, bob);
        bytes memory staleSignature = _signWith(SIGNER_PK, auth);
        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.claimGift(auth, staleSignature);

        // the new signer's signature pays the same gift
        vm.prank(relayer);
        escrow.claimGift(auth, _signWith(NEW_SIGNER_PK, auth));
        assertEq(token.balanceOf(bob), 2 * AMOUNT);
    }

    function test_signerRotation_queueLifecycle() public {
        address first = makeAddr("firstSigner");
        address second = makeAddr("secondSigner");

        // a fresh queue overwrites the pending one
        escrow.setTrustedSigner(first);
        uint64 effectiveAt = escrow.signerChangeAt();
        escrow.setTrustedSigner(second);
        assertEq(escrow.pendingSigner(), second);
        assertEq(escrow.signerChangeAt(), effectiveAt);

        // the zero address is never a valid signer
        vm.expectRevert(StonkGiftErrors.SignerZero.selector);
        escrow.setTrustedSigner(address(0));

        // once applied, nothing is queued anymore
        vm.warp(effectiveAt);
        escrow.applyTrustedSigner();
        vm.expectRevert(StonkGiftErrors.NoPendingSignerChange.selector);
        escrow.applyTrustedSigner();
    }

    function test_setChallengeWindow_ownerOnlyAndApplies() public {
        address eve = makeAddr("eveWindow");
        vm.prank(eve);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setChallengeWindow(1 hours);

        escrow.setChallengeWindow(1 hours);
        assertEq(escrow.challengeWindow(), 1 hours);
    }

    function test_admin_onlyOwner() public {
        address eve = makeAddr("eve");

        vm.startPrank(eve);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.pause();
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.unpause();
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setTrustedSigner(eve);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setNft(eve);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setFeed(address(token), eve);
        vm.stopPrank();
    }

    function test_setFeed_updatesCostBasis() public {
        bytes32 first = _deposit();
        assertEq(escrow.gifts(first).costBasisUSD, 100e8);

        MockAggregator replacement = new MockAggregator(200e8, 8);
        escrow.setFeed(address(token), address(replacement));

        assertEq(escrow.approvedToken(address(token)).feed, address(replacement));
        bytes32 second = _deposit();
        assertEq(escrow.gifts(second).costBasisUSD, 200e8);
    }

    function test_setFeed_revertsOnUnapprovedToken() public {
        vm.expectRevert(StonkGiftErrors.TokenNotApproved.selector);
        escrow.setFeed(makeAddr("unregistered"), address(feed));
    }

    function test_setNft_storesAddress() public {
        StonkGiftNFT receipt = new StonkGiftNFT(address(escrow));
        escrow.setNft(address(receipt));
        assertEq(escrow.nft(), address(receipt));
    }
}
