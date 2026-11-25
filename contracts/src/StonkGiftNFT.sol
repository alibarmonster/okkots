// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {StonkGiftErrors} from "./StonkGiftErrors.sol";

/// @title Soulbound ERC-721 receipts minted when a StonkGift is claimed.
/// @notice The escrow is the only minter, and a receipt never moves again:
///         the `_update` hook reverts every transfer and burn after mint.
///         Metadata is fully on chain — a base64 JSON document wrapping an
///         SVG card rendered from the claim-time snapshot, so later
///         UI-multiplier drift cannot rewrite what was paid out.
contract StonkGiftNFT is ERC721, StonkGiftErrors {
    /// @notice Claim-time snapshot of the gift, in display units.
    /// @dev `sharesUI` is the token's own `toUIAmount` output, captured once
    ///      by the escrow at claim, so the card stays at the share count the
    ///      recipient actually got. Strings arrive already capped by the
    ///      escrow.
    struct GiftMeta {
        string platform;
        string handle;
        string cardTheme;
        string message;
        uint256 sharesUI;
        uint256 costBasisUSD;
        uint64 claimedAt;
    }

    /// @notice Only the escrow may mint receipts.
    address public immutable minter;

    uint256 private _nextTokenId;
    mapping(uint256 => bytes32) private _giftIds;
    // internal (not private) so the test harness can assert on the exact
    // SVG bytes the metadata serves; unreachable from outside the contract
    mapping(uint256 => GiftMeta) internal _metas;

    /// @param minter_ Escrow allowed to mint; fixed because contracts are
    ///        not upgradeable.
    constructor(address minter_) ERC721("StonkGift Memorabilia", "STONK") {
        minter = minter_;
    }

    /// @notice Mints the receipt proving a claimed gift. Escrow only.
    /// @param to Recipient of the receipt; the claim's payout address.
    /// @param giftId Escrow id of the claimed gift.
    /// @param meta Claim-time snapshot; strings already capped by the escrow.
    /// @return tokenId Id of the minted receipt.
    function mint(address to, bytes32 giftId, GiftMeta calldata meta) external returns (uint256 tokenId) {
        if (msg.sender != minter) revert NotMinter();
        tokenId = _nextTokenId++;
        _metas[tokenId] = meta;
        _giftIds[tokenId] = giftId;
        _mint(to, tokenId);
    }

    /// @notice Escrow gift id the receipt proves.
    /// @param tokenId Receipt to look up.
    /// @return giftId Id the escrow minted the receipt for.
    function giftIdOf(uint256 tokenId) external view returns (bytes32) {
        _requireOwned(tokenId);
        return _giftIds[tokenId];
    }

    /// @notice Base64 JSON metadata whose image is the on-chain SVG card.
    /// @param tokenId Receipt to describe.
    /// @return uri `data:application/json;base64,` document.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        string memory svg = _buildSvg(_metas[tokenId]);
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(
                abi.encodePacked(
                    '{"name":"StonkGift #',
                    Strings.toString(tokenId),
                    '","description":"Soulbound StonkGift receipt","image":"data:image/svg+xml;base64,',
                    Base64.encode(bytes(svg)),
                    '"}'
                )
            )
        );
    }

    /// @dev Renders the receipt card. Every user string passes through
    ///      `_escape`, so no raw `&`, `<`, `>`, quote or apostrophe from user
    ///      text can reach the SVG. The accent band and share figure take
    ///      their color from the card theme's hash, so every theme string
    ///      gets a distinct palette without any on-chain registry.
    /// @param meta Stored snapshot to render.
    /// @return svg Complete `<svg>...</svg>` document.
    function _buildSvg(GiftMeta memory meta) internal pure returns (string memory) {
        string memory accent = _themeAccent(meta.cardTheme);
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" width="350" height="500" viewBox="0 0 350 500">',
            '<rect width="350" height="500" rx="16" fill="#0f172a"/>',
            '<rect width="350" height="6" rx="3" fill="',
            accent,
            '"/>',
            '<text x="175" y="40" text-anchor="middle" font-size="12" fill="',
            accent,
            '">',
            _escape(meta.cardTheme),
            "</text>",
            '<text x="175" y="80" text-anchor="middle" font-size="24" fill="#f8fafc">',
            _escape(meta.platform),
            "/",
            _escape(meta.handle),
            "</text>",
            '<text x="175" y="130" text-anchor="middle" font-size="16" fill="#94a3b8">cost basis $',
            _formatDecimal(meta.costBasisUSD, 1e8),
            "</text>",
            '<text x="175" y="180" text-anchor="middle" font-size="20" fill="',
            accent,
            '">',
            _formatDecimal(meta.sharesUI, 1e18),
            " shares</text>",
            '<text x="175" y="260" text-anchor="middle" font-size="14" fill="#e2e8f0">',
            _escape(meta.message),
            "</text></svg>"
        );
    }

    /// @dev Deterministic accent for a card theme: one of six colors chosen
    ///      by the theme string's hash. Pure and unregulated — no theme
    ///      registry, any capped theme string works, and the same theme
    ///      always renders the same card.
    function _themeAccent(string memory cardTheme) internal pure returns (string memory) {
        uint256 pick = uint256(keccak256(bytes(cardTheme))) % 6;
        if (pick == 0) return "#34d399"; // emerald
        if (pick == 1) return "#f472b6"; // pink
        if (pick == 2) return "#60a5fa"; // blue
        if (pick == 3) return "#fbbf24"; // amber
        if (pick == 4) return "#a78bfa"; // violet
        return "#fb7185"; // rose
    }

    /// @dev XML-escapes `& < > " '` into entities, the only way user text
    ///      enters the SVG. One worst-case allocation: every byte escapes
    ///      to at most six (`&quot;`).
    function _escape(string memory input) internal pure returns (string memory) {
        bytes memory src = bytes(input);
        bytes memory out = new bytes(src.length * 6);
        uint256 n;
        for (uint256 i; i < src.length; ++i) {
            bytes1 c = src[i];
            if (c == '"') {
                out[n] = "&";
                out[n + 1] = "q";
                out[n + 2] = "u";
                out[n + 3] = "o";
                out[n + 4] = "t";
                out[n + 5] = ";";
                n += 6;
            } else if (c == "&") {
                out[n] = "&";
                out[n + 1] = "a";
                out[n + 2] = "m";
                out[n + 3] = "p";
                out[n + 4] = ";";
                n += 5;
            } else if (c == "<") {
                out[n] = "&";
                out[n + 1] = "l";
                out[n + 2] = "t";
                out[n + 3] = ";";
                n += 4;
            } else if (c == ">") {
                out[n] = "&";
                out[n + 1] = "g";
                out[n + 2] = "t";
                out[n + 3] = ";";
                n += 4;
            } else if (c == "'") {
                out[n] = "&";
                out[n + 1] = "#";
                out[n + 2] = "3";
                out[n + 3] = "9";
                out[n + 4] = ";";
                n += 5;
            } else {
                out[n++] = c;
            }
        }
        // shrink the worst-case buffer to the bytes actually written
        assembly ("memory-safe") {
            mstore(out, n)
        }
        return string(out);
    }

    /// @dev Formats `value` with `scale` decimals, trimming insignificant
    ///      trailing zeros: 1020000000000000000 at scale 1e18 → "10.2",
    ///      10000000000 at scale 1e8 → "100".
    function _formatDecimal(uint256 value, uint256 scale) private pure returns (string memory) {
        uint256 whole = value / scale;
        uint256 fraction = value % scale;
        if (fraction == 0) return Strings.toString(whole);

        // fractional digits of `scale`; keeps leading zeros significant
        // (0.05 must render as "05", not "5")
        uint256 digits;
        for (uint256 s = scale / 10; s != 0; s /= 10) {
            ++digits;
        }
        while (fraction % 10 == 0 && digits > 1) {
            fraction /= 10;
            --digits;
        }

        string memory frac = Strings.toString(fraction);
        uint256 fracLen = bytes(frac).length;
        if (fracLen < digits) {
            bytes memory padded = new bytes(digits);
            for (uint256 i; i < digits - fracLen; ++i) {
                padded[i] = "0";
            }
            for (uint256 j; j < fracLen; ++j) {
                padded[digits - fracLen + j] = bytes(frac)[j];
            }
            frac = string(padded);
        }
        return string.concat(Strings.toString(whole), ".", frac);
    }

    /// @dev Receipts are soulbound: any `_update` touching an existing token
    ///      (transfer or burn) reverts; only mints pass through.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        if (_ownerOf(tokenId) != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }
}
