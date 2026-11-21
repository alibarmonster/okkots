// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Time-claim behaviour: EIP-712 signature authorization, payout to
///         the recipient bound inside the digest, policy gate, window edges.
contract ClaimTimeTest is Test {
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

    /// @dev Claim `giftId` for `recipient` with the caller set to `caller`.
    ///      Signature is built before `claimGift` so an `expectRevert` in the
    ///      calling test still targets the claim call itself.
    function _claim(bytes32 giftId, address recipient, address caller) internal {
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, recipient);
        bytes memory signature = _sign(auth);
        vm.prank(caller);
        escrow.claimGift(auth, signature);
    }

    function test_domainSeparator_matchesPlanDomain() public {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("okkots StonkGift")),
                keccak256(bytes("1")),
                block.chainid,
                address(escrow)
            )
        );
        assertEq(escrow.DOMAIN_SEPARATOR(), expected);
    }

    function test_claim_paysRecipientAndMarksClaimed() public {
        bytes32 giftId = _deposit(0);

        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectEmit(true, true, false, false);
        emit StonkGiftEscrow.GiftClaimed(giftId, bob, 0);
        escrow.claimGift(auth, signature);

        assertEq(token.balanceOf(bob), AMOUNT);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
    }

    function test_claim_revertsOnWrongSigner() public {
        bytes32 giftId = _deposit(0);
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, escrow.hashClaimAuth(auth));
        bytes memory signature = abi.encodePacked(r, s, v);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.claimGift(auth, signature);
    }

    function test_claim_revertsOnChangedRecipient() public {
        bytes32 giftId = _deposit(0);
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        // copied authorization, recipient swapped after signing
        StonkGiftEscrow.ClaimAuth memory tampered = auth;
        tampered.recipient = relayer;

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.claimGift(tampered, signature);
    }

    function test_claim_revertsAfterDeadline() public {
        bytes32 giftId = _deposit(0);
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.warp(auth.deadline + 1);
        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.claimGift(auth, signature);
    }

    function test_claim_revertsBeforeUnlock() public {
        bytes32 giftId = _deposit(2 hours);
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.TooEarly.selector);
        escrow.claimGift(auth, signature);
    }

    function test_claim_revertsAfterExpiry() public {
        bytes32 first = _deposit(0);
        bytes32 second = _deposit(0);
        uint64 expiry = escrow.gifts(first).expiryTimestamp;

        // claim window stays open one second before expiry
        vm.warp(expiry - 1);
        _claim(first, bob, relayer);
        assertEq(token.balanceOf(bob), AMOUNT);

        StonkGiftEscrow.ClaimAuth memory auth = _auth(second, bob);
        bytes memory signature = _sign(auth);

        vm.warp(expiry);
        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.claimGift(auth, signature);
    }

    function test_claim_revertsTwice() public {
        bytes32 giftId = _deposit(0);
        _claim(giftId, bob, relayer);

        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.GiftNotPending.selector);
        escrow.claimGift(auth, signature);
    }

    function test_claim_revertsOnMilestoneGift() public {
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
                unlockType: StonkGiftEscrow.UnlockType.MILESTONE,
                milestoneHash: bytes32("milestone"),
                maxCostBasisUSD: 0
            })
        );

        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.TooEarly.selector);
        escrow.claimGift(auth, signature);
    }

    function test_claim_byRelayerPaysRecipient() public {
        bytes32 giftId = _deposit(0);
        _claim(giftId, bob, relayer);

        assertEq(token.balanceOf(bob), AMOUNT);
        assertEq(token.balanceOf(relayer), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
    }

    function test_claim_revertsWhenRecipientBlockedByPolicy() public {
        bytes32 policyId = bytes32("pol");
        // configure the policy before registering it: registration now
        // requires the token to know the id
        token.setPolicy(policyId, bob, false);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);

        bytes32 giftId = _deposit(0);
        StonkGiftEscrow.ClaimAuth memory auth = _auth(giftId, bob);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.RecipientNotAuthorized.selector, bob));
        escrow.claimGift(auth, signature);
    }
}
