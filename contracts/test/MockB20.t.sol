// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IB20} from "../src/interfaces/IB20.sol";
import {MockB20} from "../src/mocks/MockB20.sol";

contract MockB20Test is Test {
    MockB20 internal token;
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public {
        token = new MockB20("AAPLt", "AAPLt", 18);
    }

    function test_toUIAmount_appliesMultiplier() public {
        token.mint(alice, 10e18);
        token.setMultiplier(1.02e18);
        assertEq(token.toUIAmount(10e18), 10.2e18);
        assertEq(token.uiMultiplier(), 1.02e18);
    }

    function test_isAuthorized_falseForUnknownPolicy() public view {
        assertFalse(token.policyExists(bytes32("x")));
        assertFalse(token.isAuthorized(bytes32("x"), alice)); // never reverts
    }

    function test_blockedAccountCannotTransfer() public {
        token.mint(alice, 1e18);
        token.setBlocked(alice, true);
        vm.prank(alice);
        vm.expectRevert(IB20.TransferBlocked.selector);
        token.transfer(bob, 1e18);
    }
}
