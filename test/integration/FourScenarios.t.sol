// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Test} from "forge-std/Test.sol";
import {IB20} from "../../src/interfaces/IB20.sol";
import {MockAggregator} from "../../src/mocks/MockAggregator.sol";
import {MockB20} from "../../src/mocks/MockB20.sol";
import {StonkGiftEscrow} from "../../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../../src/StonkGiftErrors.sol";
import {StonkGiftNFT} from "../../src/StonkGiftNFT.sol";

/// @title Shared wiring and helpers for the real-B20 scenario suite.
/// @notice Holds the escrow/NFT/feed triplet, the deterministic actors and
///         the deposit/claim/contribute helpers so the forked real-token
///         contract and the MockB20 control replay identical code paths.
contract FourScenariosBase is Test {
    StonkGiftEscrow internal escrow;
    StonkGiftNFT internal nft;
    MockAggregator internal feed;
    IB20 internal token;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal relayer = makeAddr("relayer");
    address internal recipient = makeAddr("recipient");
    address internal blocked = makeAddr("blocked");

    uint256 internal constant SIGNER_PK = 0xA11CE;
    uint256 internal constant FUNDING = 1000e18;
    uint256 internal constant AMOUNT = 10e18;
    uint256 internal constant ALICE_STAKE = 10e18;
    uint256 internal constant BOB_STAKE = 5e18;
    uint256 internal constant CAROL_STAKE = 1e18;

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    /// @dev Approves the escrow to pull every token unit `who` holds.
    function _approveEscrow(address who) internal {
        vm.prank(who);
        IERC20(address(token)).approve(address(escrow), type(uint256).max);
    }

    /// @dev TIME gift of `AMOUNT` from `who`, unlocked now, 48 h window.
    function _deposit(address who) internal returns (bytes32 giftId) {
        vm.prank(who);
        giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
                token: address(token),
                amount: AMOUNT,
                platform: "x",
                handle: "whale",
                cardTheme: "neon",
                message: "gm",
                unlockTimestamp: uint64(block.timestamp),
                expiryTimestamp: uint64(block.timestamp + 48 hours),
                unlockType: StonkGiftEscrow.UnlockType.TIME,
                milestoneHash: bytes32(0),
                maxCostBasisUSD: 0
            })
        );
    }

    /// @dev TIME-claim authorization for `who` claiming `giftId`, live 1 h.
    function _claimAuth(bytes32 giftId, address who) internal view returns (StonkGiftEscrow.ClaimAuth memory) {
        return StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: who, deadline: block.timestamp + 1 hours
        });
    }

    /// @dev Trusted-signer signature over a TIME-claim authorization.
    function _sign(StonkGiftEscrow.ClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Pot authorization for `who`; the pot id rides in the `giftId`
    ///      field of the milestone digest.
    function _potAuth(bytes32 potId, address who) internal view returns (StonkGiftEscrow.MilestoneClaimAuth memory) {
        return StonkGiftEscrow.MilestoneClaimAuth({
            giftId: potId,
            handleHash: HANDLE_HASH,
            recipient: who,
            milestoneHash: MILESTONE_HASH,
            deadline: block.timestamp + 1 hours
        });
    }

    /// @dev Trusted-signer signature over a milestone authorization.
    function _sign(StonkGiftEscrow.MilestoneClaimAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashMilestoneClaimAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Pot "x"/"whale" against `MILESTONE_HASH`, 48 h claim window.
    function _createPot() internal returns (bytes32 potId) {
        potId = escrow.createPot(address(token), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours));
    }

    /// @dev `who` contributes `amount` with no slippage guard.
    function _contribute(address who, bytes32 potId, uint256 amount) internal {
        vm.prank(who);
        escrow.contribute(potId, amount, 0);
    }
}

/// @title The four demo scenarios replayed against a real Base B20 token.
/// @notice Opt-in: every test skips unless B20_TEST_TOKEN, B20_TEST_POLICY_ID
///         and BASE_RPC_URL are all set, so CI never needs the precompile —
///         a skip is a pass. The escrow ABI is unchanged; only the token is
///         real. Forks Base at its latest block and funds actors with
///         `deal`, which writes the ERC-20 balance slot.
///         Wiring contract for the credential handoff: the policy behind
///         B20_TEST_POLICY_ID must authorize `recipient`
///         (makeAddr("recipient")) and must not authorize `blocked`
///         (makeAddr("blocked")), and the token itself must reject transfers
///         to non-allowlisted accounts with IB20.TransferBlocked.
contract FourScenariosTest is FourScenariosBase {
    /// @notice Policy registered for the token under test, from env.
    bytes32 internal policyId;

    function setUp() public {
        address tokenAddress = vm.envOr("B20_TEST_TOKEN", address(0));
        policyId = vm.envOr("B20_TEST_POLICY_ID", bytes32(0));
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (tokenAddress == address(0) || policyId == bytes32(0) || bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);

        escrow = new StonkGiftEscrow();
        nft = new StonkGiftNFT(address(escrow));
        feed = new MockAggregator(100e8, 8);
        token = IB20(tokenAddress);
        escrow.setNft(address(nft));
        escrow.setApprovedToken(tokenAddress, true, address(feed), policyId);
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));

        // ponytail: `deal` assumes storage-backed ERC-20 balances; if the
        // live token computes them in a precompile, fund from a real holder
        // address added to env — the docs/notes/b20-probe.md run decides.
        deal(tokenAddress, alice, FUNDING);
        deal(tokenAddress, bob, FUNDING);
        deal(tokenAddress, carol, FUNDING);
        _approveEscrow(alice);
        _approveEscrow(bob);
        _approveEscrow(carol);
    }

    /// @notice Scenario 1 — happy path: a relayer-submitted claim pays the
    ///         recipient bound in the signature, settles the gift and mints
    ///         one soulbound receipt.
    function test_scenario1_happyPathPaysRecipient() public {
        bytes32 giftId = _deposit(alice);
        StonkGiftEscrow.ClaimAuth memory auth = _claimAuth(giftId, recipient);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.GiftClaimed(giftId, recipient, 0);
        escrow.claimGift(auth, signature);

        assertEq(token.balanceOf(recipient), AMOUNT);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
        assertEq(nft.balanceOf(recipient), 1);
        assertEq(nft.ownerOf(0), recipient);
        assertEq(nft.giftIdOf(0), giftId);
    }

    /// @notice Scenario 2 — blocked recipient: under the registered policy
    ///         the escrow's own gate reverts `RecipientNotAuthorized`, and
    ///         without a policy gate the payout dies inside the token with
    ///         `TransferBlocked`. No funds move in either case.
    function test_scenario2_blockedRecipientRevertsAtGateAndToken() public {
        bytes32 giftId = _deposit(alice);
        StonkGiftEscrow.ClaimAuth memory auth = _claimAuth(giftId, blocked);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.RecipientNotAuthorized.selector, blocked));
        escrow.claimGift(auth, signature);

        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.PENDING));

        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        bytes32 ungated = _deposit(alice);
        StonkGiftEscrow.ClaimAuth memory ungatedAuth = _claimAuth(ungated, blocked);
        bytes memory ungatedSignature = _sign(ungatedAuth);

        vm.prank(relayer);
        vm.expectRevert(IB20.TransferBlocked.selector);
        escrow.claimGift(ungatedAuth, ungatedSignature);

        assertEq(uint8(escrow.gifts(ungated).status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
        assertEq(token.balanceOf(address(escrow)), 2 * AMOUNT);
    }

    /// @notice Scenario 3 — milestone pot: three contributors stake, one
    ///         takes only their own stake back out, and the signed milestone
    ///         claim pays the rest to the recipient with one receipt.
    function test_scenario3_milestonePotRefundsOneContributor() public {
        bytes32 potId = _createPot();
        _contribute(alice, potId, ALICE_STAKE);
        _contribute(bob, potId, BOB_STAKE);
        _contribute(carol, potId, CAROL_STAKE);

        vm.prank(carol);
        escrow.refundContribution(potId, carol);
        assertEq(token.balanceOf(carol), FUNDING);
        assertTrue(escrow.contributions(potId, carol).refunded);

        uint256 payout = ALICE_STAKE + BOB_STAKE;
        assertEq(escrow.potTotal(potId), payout);

        StonkGiftEscrow.MilestoneClaimAuth memory auth = _potAuth(potId, recipient);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        escrow.claimPot(potId, auth, signature);

        assertEq(token.balanceOf(recipient), payout);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(nft.balanceOf(recipient), 1);
        assertEq(nft.giftIdOf(0), potId);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.PotNotPending.selector);
        escrow.claimPot(potId, auth, signature);
    }

    /// @notice Scenario 4 — copied claim: the signature binds its recipient,
    ///         so replaying it with the recipient swapped reverts and the
    ///         gift stays pending.
    function test_scenario4_copiedClaimWithSwappedRecipientReverts() public {
        bytes32 giftId = _deposit(alice);
        StonkGiftEscrow.ClaimAuth memory auth = _claimAuth(giftId, recipient);
        bytes memory signature = _sign(auth);

        // copied authorization, recipient swapped after signing
        StonkGiftEscrow.ClaimAuth memory tampered = auth;
        tampered.recipient = relayer;

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.claimGift(tampered, signature);

        assertEq(token.balanceOf(relayer), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
    }
}

/// @title MockB20 control for the real-B20 scenario suite.
/// @notice Replays scenario 1's end state on the plain EVM under the same
///         `FOUNDRY_PROFILE=base` run, so the file above is never vacuous:
///         the wiring, signing and payout logic is proven even while the
///         real-token tests skip for missing credentials.
contract FourScenariosControlTest is FourScenariosBase {
    function setUp() public {
        escrow = new StonkGiftEscrow();
        nft = new StonkGiftNFT(address(escrow));
        feed = new MockAggregator(100e8, 8);
        token = IB20(address(new MockB20("AAPLt", "AAPL", 18)));
        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
        MockB20(address(token)).mint(alice, FUNDING);
        _approveEscrow(alice);
    }

    /// @notice Same end state as scenario 1: relayer claim pays the bound
    ///         recipient, settles the gift and mints one receipt.
    function test_control_happyPathPaysRecipient() public {
        bytes32 giftId = _deposit(alice);
        StonkGiftEscrow.ClaimAuth memory auth = _claimAuth(giftId, recipient);
        bytes memory signature = _sign(auth);

        vm.prank(relayer);
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.GiftClaimed(giftId, recipient, 0);
        escrow.claimGift(auth, signature);

        assertEq(token.balanceOf(recipient), AMOUNT);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
        assertEq(nft.balanceOf(recipient), 1);
        assertEq(nft.giftIdOf(0), giftId);
    }
}
