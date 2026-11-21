// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";

contract RegistryTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    address internal feed = makeAddr("feed");
    address internal rando = makeAddr("rando");
    bytes32 internal policyId = bytes32("pot-policy");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        // real mock: registration reads `decimals()` and `policyExists` off
        // the token now, so the policy must be configured before it is set
        token = new MockB20("AAPLt", "AAPL", 18);
        token.setPolicy(policyId, rando, true);
    }

    function test_setApprovedToken_emitsAndStores() public {
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.ApprovedTokenSet(address(token), true, feed, policyId);
        escrow.setApprovedToken(address(token), true, feed, policyId);

        StonkGiftEscrow.ApprovedToken memory stored = escrow.approvedToken(address(token));
        assertTrue(stored.enabled);
        assertEq(stored.feed, feed);
        assertEq(stored.policyId, policyId);
    }

    function test_setApprovedToken_onlyOwner() public {
        vm.prank(rando);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setApprovedToken(address(token), true, feed, policyId);
    }
}
