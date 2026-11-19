// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";

/// @dev StonkGiftNFT plus a test-only view of the SVG card it serves, so the
///      escaping and share-snapshot assertions read the exact bytes the
///      base64 metadata wraps instead of re-implementing the decoder.
contract StonkGiftNFTHarness is StonkGiftNFT {
    constructor(address minter_) StonkGiftNFT(minter_) {}

    /// @notice SVG card stored for `tokenId`, un-base64'd.
    function exposedSvg(uint256 tokenId) external view returns (string memory) {
        return _buildSvg(_metas[tokenId]);
    }
}

/// @notice Soulbound receipt behaviour: the escrow is the only minter, the
///         tokens never move again, and the on-chain SVG escapes every
///         user string and freezes the share count at claim time.
contract StonkGiftNFTTest is Test {
    StonkGiftNFTHarness internal nft;
    MockB20 internal token;

    address internal recipient = makeAddr("recipient");
    bytes32 internal constant GIFT_ID = keccak256("gift");
    uint256 internal constant RAW_AMOUNT = 10e18;

    function setUp() public {
        nft = new StonkGiftNFTHarness(address(this));
        token = new MockB20("AAPLt", "AAPL", 18);
    }

    /// @dev Claim-time snapshot; the escrow fills `multiplierWad` from
    ///      `IB20.uiMultiplier()` when it wires the minter in Task 9.
    function _meta(string memory message) internal view returns (StonkGiftNFT.GiftMeta memory) {
        return StonkGiftNFT.GiftMeta({
            platform: "x",
            handle: "whale",
            cardTheme: "neon",
            message: message,
            rawAmount: RAW_AMOUNT,
            multiplierWad: 1.02e18,
            costBasisUSD: 100e8,
            claimedAt: uint64(block.timestamp)
        });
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

    function test_mint_storesGiftId() public {
        uint256 tokenId = nft.mint(recipient, GIFT_ID, _meta("gm"));
        assertEq(nft.giftIdOf(tokenId), GIFT_ID);
        assertEq(nft.ownerOf(tokenId), recipient);
    }

    function test_transfer_reverts() public {
        uint256 tokenId = nft.mint(recipient, GIFT_ID, _meta("gm"));
        vm.prank(recipient);
        vm.expectRevert(StonkGiftErrors.Soulbound.selector);
        nft.transferFrom(recipient, makeAddr("other"), tokenId);
    }

    function test_tokenURI_escapesQuotesAndTags() public {
        uint256 tokenId = nft.mint(recipient, GIFT_ID, _meta('"><script>alert(1)</script>'));
        string memory svg = nft.exposedSvg(tokenId);
        assertTrue(_contains(svg, "&quot;&gt;&lt;script&gt;"), "message not escaped");
        assertFalse(_contains(svg, "<script>"), "raw tag leaked");

        // review focus: every escapable character, not just the tag case
        uint256 amp = nft.mint(recipient, GIFT_ID, _meta("&'"));
        string memory ampSvg = nft.exposedSvg(amp);
        assertTrue(_contains(ampSvg, "&amp;"), "ampersand not escaped");
        assertTrue(_contains(ampSvg, "&#39;"), "apostrophe not escaped");
        assertFalse(_contains(ampSvg, "&'"), "raw ampersand leaked");
    }

    function test_tokenURI_snapshotsShareCount() public {
        token.setMultiplier(1.02e18);
        uint256 tokenId = nft.mint(recipient, GIFT_ID, _meta("gm"));
        string memory uriBefore = nft.tokenURI(tokenId);
        string memory svgBefore = nft.exposedSvg(tokenId);

        assertTrue(_contains(uriBefore, "data:application/json;base64,"), "not base64 json");
        assertTrue(_contains(svgBefore, "10.2 shares"), "share display wrong at mint");

        // later UI-multiplier drift must not rewrite the receipt
        token.setMultiplier(3e18);
        assertEq(nft.tokenURI(tokenId), uriBefore);
        assertEq(nft.exposedSvg(tokenId), svgBefore);
    }

    function test_mint_onlyMinter() public {
        vm.prank(recipient);
        vm.expectRevert(StonkGiftErrors.NotMinter.selector);
        nft.mint(recipient, GIFT_ID, _meta("gm"));
    }
}
