// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";

contract RegistryTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;
    address internal rando = makeAddr("rando");
    bytes32 internal policyId = bytes32("pot-policy");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        // real mocks: registration reads `decimals()` and `policyExists` off
        // the token and the feed's own decimals off the aggregator, so both
        // must be wired before the registry entry is written
        token = new MockB20("AAPLt", "AAPL", 18);
        token.setPolicy(policyId, rando, true);
        feed = new MockAggregator(100e8, 8);
    }

    function test_setApprovedToken_emitsAndStores() public {
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.ApprovedTokenSet(address(token), true, address(feed), policyId, 18);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);

        StonkGiftEscrow.ApprovedToken memory stored = escrow.approvedToken(address(token));
        assertTrue(stored.enabled);
        assertEq(stored.feed, address(feed));
        assertEq(stored.policyId, policyId);
        assertEq(stored.feedDecimals, 8);
        assertEq(stored.decimals, 18);
    }

    function test_setApprovedToken_onlyOwner() public {
        vm.prank(rando);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);
    }
}
