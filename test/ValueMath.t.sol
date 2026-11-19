// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ValueMath} from "../src/libraries/ValueMath.sol";

contract ValueMathTest is Test {
    function test_value_usd_isRawTimesFeedOnly() public {
        // raw 10 (18d), feed 100e8 -> 1000e8 ($1000), multiplier deliberately absent
        assertEq(ValueMath.valueUSD(10e18, 100e8), 1000e8);
    }

    function test_percent_change_isFeedRatioOnly() public {
        assertEq(ValueMath.percentChange(100e8, 112e8), 1200); // +12.00%
        assertEq(ValueMath.percentChange(100e8, 88e8), -1200);
    }
}
