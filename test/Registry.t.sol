// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";

contract RegistryTest is Test {
    StonkGiftEscrow internal escrow;
    address internal token = makeAddr("token");
    address internal feed = makeAddr("feed");
    address internal rando = makeAddr("rando");
    bytes32 internal policyId = bytes32("pot-policy");

    function setUp() public {
        escrow = new StonkGiftEscrow();
    }

    function test_setApprovedToken_emitsAndStores() public {
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.ApprovedTokenSet(token, true, feed, policyId);
        escrow.setApprovedToken(token, true, feed, policyId);

        StonkGiftEscrow.ApprovedToken memory stored = escrow.approvedToken(token);
        assertTrue(stored.enabled);
        assertEq(stored.feed, feed);
        assertEq(stored.policyId, policyId);
    }

    function test_setApprovedToken_onlyOwner() public {
        vm.prank(rando);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setApprovedToken(token, true, feed, policyId);
    }
}
