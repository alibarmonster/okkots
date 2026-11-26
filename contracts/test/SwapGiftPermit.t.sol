// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Test} from "forge-std/Test.sol";
import {HandleLib} from "../src/libraries/HandleLib.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {MockSwapRouter} from "../src/mocks/MockSwapRouter.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @title Plain 6-dec pay token with no permit function.
contract PlainToken is ERC20 {
    constructor() ERC20("Plain", "PLN") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

/// @notice Gasless USDC gift (F10): the donor signs once, a relayer
///         submits, the escrow pulls via EIP-2612 permit, swaps to stock
///         and records the gift atomically. The gift's sender is the
///         donor, so refunds land on them and never on the relayer. The
///         donor's EIP-712 voucher binds every field they chose, so a
///         hostile relayer cannot redirect the gift while paying from
///         the donor's permit, and the permit's nonce makes the whole
///         call unrepeatable. The self-serve route stays unchanged.
contract SwapGiftPermitTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal stock;
    MockAggregator internal feed;
    MockUSDC internal usdc;
    MockSwapRouter internal router;

    address internal alice; // the donor
    address internal relayer = makeAddr("relayer"); // submits, never holds
    uint256 internal constant DONOR_PK = 0xD0D0;

    uint256 internal constant STOCK_PER_PAY = 1e12;
    uint256 internal constant AMOUNT_IN = 10e6; // $10 of USDC
    uint256 internal constant STOCK_OUT = 10e18;

    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    function setUp() public {
        alice = vm.addr(DONOR_PK);
        escrow = new StonkGiftEscrow();
        stock = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        usdc = new MockUSDC();
        router = new MockSwapRouter(STOCK_PER_PAY);

        escrow.setApprovedToken(address(stock), true, address(feed), bytes32(0));
        escrow.setPayToken(address(usdc), true);
        escrow.setSwapRouter(address(router), address(router));

        // the donor never approves and never holds ETH for gas: that is
        // the whole point of the route
        usdc.mint(alice, 1_000e6);
        stock.mint(address(router), 1_000e18);
    }

    /// @dev Gift shape, as the self-serve swap route takes it.
    function _giftParams() internal view returns (StonkGiftEscrow.DepositParams memory) {
        return StonkGiftEscrow.DepositParams({
            token: address(stock),
            amount: 0,
            platform: "x",
            handle: "whale",
            cardTheme: "neon",
            message: "gm",
            unlockTimestamp: uint64(block.timestamp),
            expiryTimestamp: uint64(block.timestamp + 48 hours),
            unlockType: StonkGiftEscrow.UnlockType.TIME,
            milestoneHash: bytes32(0),
            maxCostBasisUSD: 0
        });
    }

    /// @dev Swap leg paying `AMOUNT_IN` USDC for at least `STOCK_OUT`.
    function _swapParams() internal view returns (StonkGiftEscrow.SwapParams memory) {
        return StonkGiftEscrow.SwapParams({
            tokenIn: address(usdc),
            amountIn: AMOUNT_IN,
            minStockOut: STOCK_OUT,
            fee: 3000,
            deadline: block.timestamp + 30 minutes
        });
    }

    /// @dev The donor's signed intent, rebuilt exactly as the escrow does.
    function _auth(
        StonkGiftEscrow.DepositParams memory p,
        StonkGiftEscrow.SwapParams memory s,
        address donor,
        uint256 giftDeadline
    ) internal view returns (StonkGiftEscrow.SwapGiftAuth memory) {
        return StonkGiftEscrow.SwapGiftAuth({
            donor: donor,
            stockToken: p.token,
            payToken: s.tokenIn,
            payAmount: s.amountIn,
            minStockOut: s.minStockOut,
            handleHash: HandleLib.hash(p.platform, p.handle),
            platform: p.platform,
            handle: p.handle,
            cardTheme: p.cardTheme,
            message: p.message,
            unlockTimestamp: p.unlockTimestamp,
            expiryTimestamp: p.expiryTimestamp,
            unlockType: p.unlockType,
            milestoneHash: p.milestoneHash,
            nonce: escrow.depositNonce(donor),
            deadline: giftDeadline
        });
    }

    /// @dev EIP-2612 permit signature parts from `DONOR_PK` over the pull.
    function _permitParts(uint256 amountIn, uint256 permitDeadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash = keccak256(
            abi.encode(
                PERMIT_TYPEHASH, vm.addr(DONOR_PK), address(escrow), amountIn, usdc.nonces(vm.addr(DONOR_PK)), permitDeadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(DONOR_PK, digest);
    }

    /// @dev EIP-2612 permit signature from `DONOR_PK` over the pull.
    function _permitSig(uint256 amountIn, uint256 permitDeadline) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = _permitParts(amountIn, permitDeadline);
        return abi.encodePacked(r, s, v);
    }

    /// @dev EIP-712 gift voucher from `DONOR_PK` over the rebuilt intent.
    function _giftSig(StonkGiftEscrow.SwapGiftAuth memory auth) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(DONOR_PK, escrow.hashSwapGiftAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    /// @dev The full gasless call, submitted by the relayer.
    function _gasless(
        StonkGiftEscrow.DepositParams memory p,
        StonkGiftEscrow.SwapParams memory s,
        uint256 giftDeadline,
        uint256 permitDeadline
    ) internal returns (bytes32) {
        bytes memory permitSig = _permitSig(s.amountIn, permitDeadline);
        bytes memory giftSig = _giftSig(_auth(p, s, vm.addr(DONOR_PK), giftDeadline));
        vm.prank(relayer);
        return escrow.createGiftWithSwapPermit(
            p, s, vm.addr(DONOR_PK), giftDeadline, permitDeadline, permitSig, giftSig
        );
    }

    /// @notice The relayer submits; the gift is the donor's, sized and priced
    ///         exactly like a self-serve swap gift.
    function test_gaslessGift_giftBelongsToDonor() public {
        uint256 donorUsdcBefore = usdc.balanceOf(alice);

        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        bytes32 giftId =
            keccak256(abi.encode(address(escrow), block.chainid, alice, escrow.depositNonce(alice)));

        vm.prank(relayer);
        bytes32 created = escrow.createGiftWithSwapPermit(
            p, s, alice, block.timestamp + 1 hours, block.timestamp + 1 hours, _permitSig(AMOUNT_IN, block.timestamp + 1 hours),
            _giftSig(_auth(p, s, alice, block.timestamp + 1 hours))
        );
        assertEq(created, giftId, "gift id keyed off the donor's nonce");

        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(gift.sender, alice, "sender is the donor, never the relayer");
        assertEq(gift.token, address(stock));
        assertEq(gift.amount, STOCK_OUT, "gift sized by the measured swap output");
        assertEq(gift.costBasisUSD, AMOUNT_IN * 100, "cost basis is the donor's real spend");
        assertEq(uint8(gift.status), uint8(StonkGiftEscrow.GiftStatus.PENDING));

        // the donor paid, the relayer moved nothing of its own
        assertEq(usdc.balanceOf(alice), donorUsdcBefore - AMOUNT_IN);
        assertEq(usdc.balanceOf(relayer), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0, "escrow never holds pay tokens");
        assertEq(stock.balanceOf(address(escrow)), STOCK_OUT);
    }

    /// @notice Refunds after expiry land on the donor — the relayer is
    ///         nothing but a submitter.
    function test_gaslessGift_refundLandsOnDonor() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        p.unlockTimestamp = uint64(block.timestamp + 1 hours);
        p.expiryTimestamp = uint64(block.timestamp + 25 hours);

        bytes32 giftId = _gasless(p, _swapParams(), block.timestamp + 1 hours, block.timestamp + 1 hours);

        uint256 donorStockBefore = stock.balanceOf(alice);
        vm.warp(block.timestamp + 26 hours);
        vm.prank(alice);
        escrow.refundExpiredGift(giftId);

        assertEq(stock.balanceOf(alice), donorStockBefore + STOCK_OUT, "the donor received the stock");
        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(uint8(gift.status), uint8(StonkGiftEscrow.GiftStatus.REFUNDED));
    }

    /// @notice A hostile relayer cannot change any donor-chosen field:
    ///         the rebuilt intent no longer matches the donor's voucher.
    function test_gaslessGift_tamperedHandleReverts() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        uint256 deadline = block.timestamp + 1 hours;
        // the voucher is signed for the real handle; the relayer swaps in
        // an imposter before submitting
        bytes memory giftSig = _giftSig(_auth(p, s, alice, deadline));
        bytes memory permitSig = _permitSig(AMOUNT_IN, deadline);
        p.handle = "imposter";

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
    }

    /// @notice Same for the money: a relayer cannot spend more of the
    ///         donor's permit than the donor approved.
    function test_gaslessGift_tamperedAmountReverts() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory giftSig = _giftSig(_auth(p, s, alice, deadline));
        bytes memory permitSig = _permitSig(AMOUNT_IN, deadline);
        s.amountIn = 2 * AMOUNT_IN;
        s.minStockOut = 2 * STOCK_OUT;

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
    }

    /// @notice And for the schedule: no silently extending the lock.
    function test_gaslessGift_tamperedUnlockReverts() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory giftSig = _giftSig(_auth(p, s, alice, deadline));
        bytes memory permitSig = _permitSig(AMOUNT_IN, deadline);
        p.unlockTimestamp = uint64(block.timestamp + 1 days);

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
    }

    /// @notice A voucher signed by anyone but the donor is worthless.
    function test_gaslessGift_wrongSignerReverts() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory permitSig = _permitSig(AMOUNT_IN, deadline);
        // signed by someone else over the donor's intent
        (uint8 v, bytes32 r, bytes32 sSig) = vm.sign(0xB0B, escrow.hashSwapGiftAuth(_auth(p, s, alice, deadline)));

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.createGiftWithSwapPermit(
            p, s, alice, deadline, deadline, permitSig, abi.encodePacked(r, sSig, v)
        );
    }

    /// @notice The donor's voucher has its own lifetime.
    function test_gaslessGift_expiredVoucherReverts() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        // sign before expectRevert: the hash staticcall would consume it
        bytes memory permitSig = _permitSig(AMOUNT_IN, block.timestamp + 1 hours);
        bytes memory giftSig = _giftSig(_auth(p, s, alice, block.timestamp - 1));

        vm.prank(relayer);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.createGiftWithSwapPermit(
            p, s, alice, block.timestamp - 1, block.timestamp + 1 hours, permitSig, giftSig
        );
    }

    /// @notice Replaying the same voucher cannot mint a second gift: the
    ///         permit's nonce is spent, so the pull reverts no matter how
    ///         many relayers try.
    function test_gaslessGift_replayFailsOnPermitNonce() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory permitSig = _permitSig(AMOUNT_IN, deadline);
        bytes memory giftSig = _giftSig(_auth(p, s, alice, deadline));

        vm.startPrank(relayer);
        bytes32 first = escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
        vm.expectRevert();
        escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
        vm.stopPrank();

        // exactly one gift exists
        assertEq(uint8(escrow.gifts(first).status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
    }

    /// @notice The self-serve route is untouched: an approved, plain
    ///         transferFrom gift still works side by side.
    function test_gaslessGift_selfServeRouteUnaffected() public {
        usdc.mint(relayer, 100e6);
        vm.startPrank(relayer);
        usdc.approve(address(escrow), type(uint256).max);
        escrow.createGiftWithSwap(_giftParams(), _swapParams());
        vm.stopPrank();
    }

    /// @notice Enabling a pay token without a permit function fails at
    ///         registration, not at the first gasless gift.
    function test_setPayToken_rejectsTokenWithoutPermit() public {
        PlainToken plain = new PlainToken();
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.PayTokenPermitUnsupported.selector, address(plain)));
        escrow.setPayToken(address(plain), true);
    }

    /// @notice Mempool permit front-running cannot DoS the gasless gift:
    ///         the escrow proceeds with the existing allowance, and replay
    ///         still fails because `depositNonce[donor]` advances.
    function test_gaslessGift_frontrunPermitStillSucceedsAndCannotReplay() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory permitSig = _permitSig(AMOUNT_IN, deadline);
        bytes memory giftSig = _giftSig(_auth(p, s, alice, deadline));

        // third party front-runs the permit into USDC directly
        (uint8 v, bytes32 r, bytes32 sigS) = _permitParts(AMOUNT_IN, deadline);
        vm.prank(makeAddr("frontrunner"));
        usdc.permit(alice, address(escrow), AMOUNT_IN, deadline, v, r, sigS);

        vm.startPrank(relayer);
        bytes32 giftId = escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.createGiftWithSwapPermit(p, s, alice, deadline, deadline, permitSig, giftSig);
        vm.stopPrank();

        assertEq(uint8(escrow.gifts(giftId).status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
        assertEq(escrow.depositNonce(alice), 1);
    }
}
