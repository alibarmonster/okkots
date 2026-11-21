// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";

/// @notice Wiring the receipt NFT and the transfer policy must fail closed
///         at configuration time: a receipt contract whose minter is not
///         this escrow, or a policy id the token never configured, is
///         rejected when set — not discovered at the first claim.
contract ConfigTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    address internal feed = makeAddr("feed");
    bytes32 internal policyId = bytes32("cfg-policy");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        token = new MockB20("AAPLt", "AAPL", 18);
    }

    function test_setNft_revertsOnForeignMinter() public {
        StonkGiftNFT foreign = new StonkGiftNFT(makeAddr("other-escrow"));
        vm.expectRevert(StonkGiftErrors.NftMinterMismatch.selector);
        escrow.setNft(address(foreign));
    }

    function test_setNft_allowsZero() public {
        escrow.setNft(address(0));
        assertEq(escrow.nft(), address(0));
    }

    function test_setApprovedToken_revertsOnUnknownPolicy() public {
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.PolicyMissing.selector, policyId));
        escrow.setApprovedToken(address(token), true, feed, policyId);
    }

    function test_setApprovedToken_allowsZeroPolicy() public {
        escrow.setApprovedToken(address(token), true, feed, bytes32(0));

        StonkGiftEscrow.ApprovedToken memory stored = escrow.approvedToken(address(token));
        assertTrue(stored.enabled);
        assertEq(stored.feed, feed);
        assertEq(stored.policyId, bytes32(0));
    }
}
