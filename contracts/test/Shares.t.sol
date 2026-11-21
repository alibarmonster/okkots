// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";

// reuses the SVG-exposing harness from the NFT suite
import {StonkGiftNFTHarness} from "./StonkGiftNFT.t.sol";

/// @notice Share snapshots at claim time: the escrow converts the raw payout
///         through `IB20.toUIAmount` exactly once, the receipt stores only
///         that pre-multiplied value, and the approved-token registry pins
///         tokens to 18 decimals so raw and UI units can never diverge.
contract SharesTest is Test {
    StonkGiftEscrow internal escrow;
    StonkGiftNFTHarness internal nft;
    MockB20 internal token;
    MockAggregator internal feed;

    address internal alice = makeAddr("alice");
    address internal recipient = makeAddr("recipient");
    address internal relayer = makeAddr("relayer");
    uint256 internal constant SIGNER_PK = 0xA11CE;

    uint256 internal constant AMOUNT = 10e18;
    bytes32 internal constant GIFT_ID = keccak256("shares");
    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));

    function setUp() public {
        escrow = new StonkGiftEscrow();
        nft = new StonkGiftNFTHarness(address(escrow));
        token = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
        token.mint(alice, 1000e18);
        vm.prank(alice);
        token.approve(address(escrow), type(uint256).max);
    }

    /// @dev Default deposit: TIME gift of `AMOUNT` unlocked now, 48 h window.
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

    /// @dev Relayer-submitted claim of `giftId` for `who`.
    function _claim(bytes32 giftId, address who) internal {
        StonkGiftEscrow.ClaimAuth memory auth = StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: who, deadline: block.timestamp + 1 hours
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

    function test_sharesUseToUIAmount() public {
        token.setMultiplier(1.02e18);
        bytes32 giftId = _deposit();
        _claim(giftId, recipient);

        assertEq(token.balanceOf(recipient), AMOUNT);
        // 10 raw * 1.02 must arrive at the receipt already multiplied
        assertTrue(_contains(nft.exposedSvg(0), "10.2 shares"), "receipt shares are not the toUIAmount snapshot");
    }

    function test_nftNoLongerComputesMultiplier() public {
        // The shape assertion itself: `GiftMeta` carries no multiplier field,
        // so this construction only compiles when the NFT stores the
        // pre-multiplied share count instead of re-deriving it.
        StonkGiftNFT.GiftMeta memory meta = StonkGiftNFT.GiftMeta({
            platform: "x",
            handle: "whale",
            cardTheme: "neon",
            message: "gm",
            sharesUI: 10.2e18,
            costBasisUSD: 100e8,
            claimedAt: uint64(block.timestamp)
        });

        vm.prank(address(escrow));
        uint256 tokenId = nft.mint(recipient, GIFT_ID, meta);

        assertTrue(_contains(nft.exposedSvg(tokenId), "10.2 shares"), "receipt echoes the stored shares, not a product");
    }

    function test_setApprovedToken_revertsOnNonEighteenDecimals() public {
        MockB20 odd = new MockB20("ODDt", "ODD", 6);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TokenDecimalsUnsupported.selector, 6));
        escrow.setApprovedToken(address(odd), true, address(feed), bytes32(0));

        // the rejected token never enters the registry
        assertFalse(escrow.approvedToken(address(odd)).enabled);
    }
}
