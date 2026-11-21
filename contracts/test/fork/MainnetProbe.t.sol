// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {Test} from "forge-std/Test.sol";
import {IB20} from "../../src/interfaces/IB20.sol";

/// @title Base mainnet probe for the real B20 surface (AAPLc).
/// @notice Opt-in like the integration suite: skips when BASE_RPC_URL or
///         B20_AAPLC is unset, so the plain-EVM default profile and CI never
///         touch the fork — a skip is a pass, never a blocker. With both set,
///         the probe calls the live token, logs the observed numbers (run with
///         -vv) and asserts the values MockB20 assumes; a failure here is the
///         signal to correct the mock, and the logged answers are recorded in
///         docs/notes/b20-probe.md.
contract MainnetProbeTest is Test {
    /// @notice Live AAPLc, from B20_AAPLC; address(0) until setUp forks.
    IB20 internal aaplc;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        address token = vm.envOr("B20_AAPLC", address(0));
        // B20 calls need a forge build with Base precompiles; without an explicit opt-in the
        // probe would fork and revert instead of reporting anything useful.
        bool optIn = vm.envOr("B20_PROBE", false);
        if (!optIn || bytes(rpc).length == 0 || token == address(0)) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        aaplc = IB20(token);
    }

    /// @notice Live decimals are 8: every Coinbase tokenized stock reports 8 decimals
    ///         (verified against the public Tokenized Stocks API), which is why the escrow
    ///         stores per-token decimals instead of assuming 18.
    function test_probe_decimalsMatchLiveToken() public view {
        uint8 decimals = aaplc.decimals();
        console2.log("AAPLc decimals:", decimals);
        assertEq(decimals, 8);
    }

    /// @notice Total-return UI multiplier: logged for the probe notes, pinned
    ///         at >= 1e18 because a total-return multiplier never falls below
    ///         issuance.
    function test_probe_uiMultiplierIsTotalReturn() public view {
        uint256 multiplier = aaplc.uiMultiplier();
        console2.log("AAPLc uiMultiplier (wad):", multiplier);
        console2.log("AAPLc toUIAmount(1e18):", aaplc.toUIAmount(1e18));
        assertGe(multiplier, 1e18);
    }

    /// @notice Unknown policy ids must read as unrestricted, mirroring the
    ///         mock: policyExists false and isAuthorized false without revert,
    ///         so the escrow gate treats them as ungated.
    function test_probe_unknownPolicyIsUnrestricted() public view {
        bytes32 unknown = keccak256("okkots-probe-unknown-policy");
        bool exists = aaplc.policyExists(unknown);
        bool authorized = aaplc.isAuthorized(unknown, address(this));
        console2.log("policyExists(unknown):", exists);
        console2.log("isAuthorized(unknown, probe):", authorized);
        assertFalse(exists);
        assertFalse(authorized);
    }
}
