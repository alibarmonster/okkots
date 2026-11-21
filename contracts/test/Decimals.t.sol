// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

// reuses the SVG-exposing harness from the NFT suite
import {StonkGiftNFTHarness} from "./StonkGiftNFT.t.sol";

/// @notice Real B20 tokens report 8 decimals, not 18: the registry accepts
///         them, rejects only zero and above 18, and the escrow rescales the
///         share snapshot to 18 decimals at the mint boundary so an 8-decimal
///         gift prints the same card as an 18-decimal one of equal value.
contract DecimalsTest is Test {
    StonkGiftEscrow internal escrow;
    StonkGiftNFTHarness internal nft;
    MockB20 internal token; // 8-decimal stand-in for a real B20
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal recipient = makeAddr("recipient");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));

    function setUp() public {
        escrow = new StonkGiftEscrow();
        nft = new StonkGiftNFTHarness(address(escrow));
        token = new MockB20("AAPLc", "AAPL", 8);
        feed = new MockAggregator(100e8, 8);
        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
        token.mint(alice, 1000e8);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    function test_eightDecimalTokenCanBeApproved() public {
        StonkGiftEscrow.ApprovedToken memory stored = escrow.approvedToken(address(token));
        assertTrue(stored.enabled);
        assertEq(stored.decimals, 8);
        assertEq(stored.feedDecimals, 8);
    }

    function test_rejectsZeroAndNineteenDecimals() public {
        MockB20 zero = new MockB20("ZEROt", "ZERO", 0);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TokenDecimalsUnsupported.selector, 0));
        escrow.setApprovedToken(address(zero), true, address(feed), bytes32(0));

        MockB20 nineteen = new MockB20("NINEt", "NINE", 19);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TokenDecimalsUnsupported.selector, 19));
        escrow.setApprovedToken(address(nineteen), true, address(feed), bytes32(0));

        // neither rejected token entered the registry
        assertFalse(escrow.approvedToken(address(zero)).enabled);
        assertFalse(escrow.approvedToken(address(nineteen)).enabled);
    }

    function test_shareSnapshotNormalisedTo18() public {
        // 8d token, 1.0 share, multiplier 1.02 => toUIAmount 1.02e8 => sharesUI 1.02e18
        token.setMultiplier(1.02e18);
        bytes32 giftId = _deposit(1e8);
        _claim(giftId);

        assertTrue(_contains(nft.exposedSvg(0), "1.02 shares"), "sharesUI not normalised to 18 decimals");
    }

    function test_fullLifecycle_eightDecimalToken() public {
        // deposit, claim, NFT prints 10.2 shares for 10.0 raw
        token.setMultiplier(1.02e18);
        bytes32 giftId = _deposit(10e8);
        _claim(giftId);

        assertEq(token.balanceOf(recipient), 10e8);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
        assertTrue(_contains(nft.exposedSvg(0), "10.2 shares"), "receipt did not print 10.2 shares for 10.0 raw");
    }

    /// @dev TIME gift of `amount` raw units, unlocked now, 48 h window.
    function _deposit(uint256 amount) internal returns (bytes32 giftId) {
        vm.prank(alice);
        giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
                token: address(token),
                amount: amount,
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

    /// @dev Relayer-submitted claim of `giftId` for the recipient.
    function _claim(bytes32 giftId) internal {
        StonkGiftEscrow.ClaimAuth memory auth = StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: recipient, deadline: block.timestamp + 1 hours
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashClaimAuth(auth));
        vm.prank(relayer);
        escrow.claimGift(auth, abi.encodePacked(r, s, v));
    }

    /// @dev True when `needle` appears verbatim in `haystack`.
    function _contains(string memory haystack, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(haystack);
        bytes memory n = bytes(needle);
        if (n.length == 0) return true;
        for (uint256 i; i + n.length <= h.length; ++i) {
            uint256 j;
            while (j < n.length && h[i + j] == n[j]) ++j;
            if (j == n.length) return true;
        }
        return false;
    }
}
