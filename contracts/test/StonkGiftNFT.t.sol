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

    function setUp() public {
        nft = new StonkGiftNFTHarness(address(this));
        token = new MockB20("AAPLt", "AAPL", 18);
    }

    /// @dev Claim-time snapshot; the escrow fills `sharesUI` from
    ///      `IB20.toUIAmount(rawAmount)` when it settles the claim.
    function _meta(string memory message) internal view returns (StonkGiftNFT.GiftMeta memory) {
        return StonkGiftNFT.GiftMeta({
            platform: "x",
            handle: "whale",
            cardTheme: "neon",
            message: message,
            sharesUI: 10.2e18,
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

    /// @dev Snapshot with a chosen card theme; the other fields match `_meta`.
    function _metaTheme(string memory cardTheme) internal view returns (StonkGiftNFT.GiftMeta memory) {
        return StonkGiftNFT.GiftMeta({
            platform: "x",
            handle: "whale",
            cardTheme: cardTheme,
            message: "gm",
            sharesUI: 10.2e18,
            costBasisUSD: 100e8,
            claimedAt: uint64(block.timestamp)
        });
    }

    function test_themeAccent_deterministicPerTheme() public {
        uint256 a = nft.mint(recipient, GIFT_ID, _metaTheme("neon"));
        uint256 b = nft.mint(recipient, GIFT_ID, _metaTheme("neon"));

        // the same theme renders the same card, byte for byte
        assertEq(nft.exposedSvg(a), nft.exposedSvg(b));

        // and its accent is the hash-selected palette entry
        string[6] memory palette = ["#34d399", "#f472b6", "#60a5fa", "#fbbf24", "#a78bfa", "#fb7185"];
        string memory accent = palette[uint256(keccak256("neon")) % 6];
        assertTrue(_contains(nft.exposedSvg(a), accent), "theme accent missing");
    }

    function test_themeAccent_variesAcrossThemes() public {
        string[6] memory themes = ["diamond hands", "paper hands", "to the moon", "neon", "gm", "wagmi"];
        uint256 distinct;
        uint256 seen;
        for (uint256 i; i < themes.length; ++i) {
            uint256 pick = uint256(keccak256(bytes(themes[i]))) % 6;
            if (seen & (1 << pick) == 0) {
                seen |= 1 << pick;
                ++distinct;
            }
            // whatever the pick, the card renders it and stays escapable
            uint256 id = nft.mint(recipient, GIFT_ID, _metaTheme(themes[i]));
            assertTrue(_contains(nft.exposedSvg(id), themes[i]), "theme text missing");
        }
        assertGt(distinct, 1, "every theme collapsed onto one color");
    }

    function test_themeAccent_unicodeThemeEscapesSafely() public {
        uint256 id = nft.mint(recipient, GIFT_ID, _metaTheme(unicode"to the moon 🚀 <3"));
        string memory svg = nft.exposedSvg(id);
        assertTrue(_contains(svg, unicode"to the moon 🚀"), "unicode theme mangled");
        assertTrue(_contains(svg, "&lt;3"), "tag character not escaped");
    }

    function test_mint_onlyMinter() public {
        vm.prank(recipient);
        vm.expectRevert(StonkGiftErrors.NotMinter.selector);
        nft.mint(recipient, GIFT_ID, _meta("gm"));
    }
}
