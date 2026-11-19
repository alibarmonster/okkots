// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {HandleLib} from "../src/libraries/HandleLib.sol";

/// @dev Externalizes the internal library call so `vm.expectRevert` can
///      observe the revert one call frame below the cheatcode call.
contract HandleLibHarness {
    function hash(string calldata platform, string calldata handle) external pure returns (bytes32) {
        return HandleLib.hash(platform, handle);
    }
}

contract HandleLibTest is Test {
    HandleLibHarness internal harness = new HandleLibHarness();

    function test_xAndTwitchHashDiffer() public pure {
        assertTrue(HandleLib.hash("x", "alice") != HandleLib.hash("twitch", "alice"));
    }

    function test_upperCaseIsLowered() public pure {
        assertEq(HandleLib.hash("x", "ALICE"), HandleLib.hash("x", "alice"));
    }

    function test_rejectsAtSign() public {
        vm.expectRevert(HandleLib.HandleInvalid.selector);
        harness.hash("x", "@alice");
    }
}
