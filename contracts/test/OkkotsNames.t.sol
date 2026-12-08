// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {OkkotsNames} from "../src/OkkotsNames.sol";
import {HandleLib} from "../src/libraries/HandleLib.sol";

contract OkkotsNamesTest is Test {
    OkkotsNames internal names;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");
    address internal owner;
    uint256 internal ownerPk;
    address internal stranger;
    uint256 internal strangerPk;

    uint256 internal constant DEADLINE = 1_900_000_000;

    event NameRegistered(
        bytes32 indexed nameHash, string name, address indexed owner, string displayName, string bio
    );
    event ProfileUpdated(bytes32 indexed nameHash, string displayName, string bio);

    function setUp() public {
        names = new OkkotsNames();
        (owner, ownerPk) = makeAddrAndKey("owner");
        (stranger, strangerPk) = makeAddrAndKey("stranger");
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _registerSig(uint256 pk, address who, uint256 nonce) internal view returns (bytes memory) {
        return _sign(pk, names.hashRegister("alice", who, "Alice", "gm", nonce, DEADLINE));
    }

    function _profileSig(uint256 pk, uint256 nonce) internal view returns (bytes memory) {
        return _sign(pk, names.hashSetProfile("alice", "Alice B", "gm again", nonce, DEADLINE));
    }

    function _registerAlice() internal {
        vm.prank(alice);
        names.register("alice", "Alice", "gm");
    }

    function _filler(uint256 len) internal pure returns (string memory) {
        return string(new bytes(len)); // content is irrelevant, only the byte length is capped
    }

    // ---- hashing ----

    function test_handleHashOf_matchesHandleLibAndFrontend() public view {
        assertEq(names.handleHashOf("alice"), HandleLib.hash("okkots", "alice"));
        assertEq(names.handleHashOf("alice"), 0xfe86df8d5bdf6d1b5f0fdbda1b316ee0723649ac322c58f0bef91b73b2c9249b);
    }

    // ---- register ----

    function test_register_storesOwnerNameAndProfile() public {
        vm.expectEmit(true, true, false, true, address(names));
        emit NameRegistered(names.handleHashOf("alice"), "alice", alice, "Alice", "gm");
        _registerAlice();

        assertEq(names.ownerOf("alice"), alice);
        assertEq(names.nameOf(alice), "alice");
        (string memory displayName, string memory bio) = names.profileOf("alice");
        assertEq(displayName, "Alice");
        assertEq(bio, "gm");
        assertEq(names.ownerOf("nobody"), address(0));
        assertEq(names.nameOf(bob), "");
    }

    function test_acceptsBoundaryNames() public {
        vm.prank(alice);
        names.register("abc", "", "");
        vm.prank(bob);
        names.register("a_1", "", "");
        vm.prank(relayer);
        names.register("abcdefghij0123456789", "", "");
        assertEq(names.ownerOf("abc"), alice);
        assertEq(names.ownerOf("a_1"), bob);
        assertEq(names.ownerOf("abcdefghij0123456789"), relayer);
    }

    function test_rejectsInvalidNames() public {
        string[7] memory bad =
            ["ab", "abcdefghij01234567890", unicode"Alice", "al-ice", "al ice", unicode"alicé", ""];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(OkkotsNames.NameInvalid.selector);
            vm.prank(alice);
            names.register(bad[i], "", "");
        }
    }

    function test_rejectsEveryReservedName() public {
        string[9] memory reserved =
            ["dashboard", "claim", "overlay", "receipt", "api", "gift", "admin", "okkots", "_next"];
        for (uint256 i; i < reserved.length; ++i) {
            vm.expectRevert(OkkotsNames.NameReserved.selector);
            vm.prank(alice);
            names.register(reserved[i], "", "");
        }
    }

    function test_rejectsTakenName() public {
        _registerAlice();
        vm.expectRevert(OkkotsNames.NameTaken.selector);
        vm.prank(bob);
        names.register("alice", "", "");
    }

    function test_rejectsSecondNameForOwner() public {
        _registerAlice();
        vm.expectRevert(OkkotsNames.OwnerHasName.selector);
        vm.prank(alice);
        names.register("alice2", "", "");
    }

    function test_profileCaps() public {
        vm.prank(alice);
        names.register("alice", _filler(48), _filler(160));

        vm.expectRevert(OkkotsNames.ProfileTooLong.selector);
        vm.prank(bob);
        names.register("bob", _filler(49), "");

        vm.expectRevert(OkkotsNames.ProfileTooLong.selector);
        vm.prank(bob);
        names.register("bob", "", _filler(161));
    }

    // ---- registerFor ----

    function test_registerFor_relayedByAnyone() public {
        bytes memory sig = _registerSig(ownerPk, owner, 0);
        vm.expectEmit(true, true, false, true, address(names));
        emit NameRegistered(names.handleHashOf("alice"), "alice", owner, "Alice", "gm");
        vm.prank(relayer);
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, sig);

        assertEq(names.ownerOf("alice"), owner);
        assertEq(names.nameOf(owner), "alice");
        assertEq(names.nonces(owner), 1);
    }

    function test_registerFor_wrongSigner() public {
        bytes memory sig = _registerSig(strangerPk, owner, 0);
        vm.expectRevert(OkkotsNames.InvalidSignature.selector);
        vm.prank(relayer);
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, sig);
    }

    function test_registerFor_expired() public {
        bytes memory sig = _registerSig(ownerPk, owner, 0);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(OkkotsNames.SignatureExpired.selector);
        vm.prank(relayer);
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, sig);
    }

    function test_registerFor_replay() public {
        bytes memory sig = _registerSig(ownerPk, owner, 0);
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, sig);
        vm.expectRevert(OkkotsNames.InvalidSignature.selector);
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, sig);
    }

    function test_registerFor_malformedSignature() public {
        vm.expectRevert(OkkotsNames.InvalidSignature.selector);
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, new bytes(64));
    }

    // ---- setProfile ----

    function test_setProfile_ownerUpdatesAndEmits() public {
        _registerAlice();
        vm.expectEmit(true, false, false, true, address(names));
        emit ProfileUpdated(names.handleHashOf("alice"), "Alice B", "gm again");
        vm.prank(alice);
        names.setProfile("alice", "Alice B", "gm again");

        (string memory displayName, string memory bio) = names.profileOf("alice");
        assertEq(displayName, "Alice B");
        assertEq(bio, "gm again");
    }

    function test_setProfile_nonOwner() public {
        _registerAlice();
        vm.expectRevert(OkkotsNames.NotNameOwner.selector);
        vm.prank(bob);
        names.setProfile("alice", "x", "y");

        vm.expectRevert(OkkotsNames.NotNameOwner.selector);
        vm.prank(alice);
        names.setProfile("ghost", "x", "y");
    }

    function test_setProfile_capsApply() public {
        _registerAlice();
        vm.expectRevert(OkkotsNames.ProfileTooLong.selector);
        vm.prank(alice);
        names.setProfile("alice", _filler(49), "");
    }

    // ---- setProfileFor ----

    function _registerOwnerAlice() internal {
        names.registerFor("alice", owner, "Alice", "gm", DEADLINE, _registerSig(ownerPk, owner, 0));
    }

    function test_setProfileFor_relayed() public {
        _registerOwnerAlice();
        bytes memory sig = _profileSig(ownerPk, 1);
        vm.expectEmit(true, false, false, true, address(names));
        emit ProfileUpdated(names.handleHashOf("alice"), "Alice B", "gm again");
        vm.prank(relayer);
        names.setProfileFor("alice", "Alice B", "gm again", DEADLINE, sig);

        (string memory displayName, string memory bio) = names.profileOf("alice");
        assertEq(displayName, "Alice B");
        assertEq(bio, "gm again");
        assertEq(names.nonces(owner), 2);
    }

    function test_setProfileFor_unregisteredName() public {
        bytes memory sig = _profileSig(ownerPk, 0);
        vm.expectRevert(OkkotsNames.NotNameOwner.selector);
        names.setProfileFor("alice", "Alice B", "gm again", DEADLINE, sig);
    }

    function test_setProfileFor_wrongSigner() public {
        _registerOwnerAlice();
        bytes memory sig = _profileSig(strangerPk, 1);
        vm.expectRevert(OkkotsNames.InvalidSignature.selector);
        names.setProfileFor("alice", "Alice B", "gm again", DEADLINE, sig);
    }

    function test_setProfileFor_expired() public {
        _registerOwnerAlice();
        bytes memory sig = _profileSig(ownerPk, 1);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(OkkotsNames.SignatureExpired.selector);
        names.setProfileFor("alice", "Alice B", "gm again", DEADLINE, sig);
    }

    function test_setProfileFor_replay() public {
        _registerOwnerAlice();
        bytes memory sig = _profileSig(ownerPk, 1);
        names.setProfileFor("alice", "Alice B", "gm again", DEADLINE, sig);
        vm.expectRevert(OkkotsNames.InvalidSignature.selector);
        names.setProfileFor("alice", "Alice B", "gm again", DEADLINE, sig);
    }

    // ---- digests ----

    function test_digestsMatchFrontend() public {
        deployCodeTo("OkkotsNames.sol:OkkotsNames", address(0x1000000000000000000000000000000000000001));
        vm.chainId(84532);
        OkkotsNames pinned = OkkotsNames(address(0x1000000000000000000000000000000000000001));

        assertEq(
            pinned.hashRegister(
                "alice", 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266, "Alice", "gm", 0, 1_900_000_000
            ),
            0x37e712506a5db236d3758229031a6323b604fec674556ce1719a8a6d83f7e174
        );
        assertEq(
            pinned.hashSetProfile("alice", "Alice B", "gm again", 1, 1_900_000_000),
            0x62f893271ff97a2b07128e0eb93209c0b9fe0ea1209954a3f82273d6c62d04bc
        );
    }
}
