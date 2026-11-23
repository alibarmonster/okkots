// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {HandleLib} from "../src/libraries/HandleLib.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {MockSwapRouter} from "../src/mocks/MockSwapRouter.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice Swap-paid gift behaviour: the USDC route through the mock
///         router, its guards, the pay-token/stock registry separation,
///         and the two cost bases — the sender's real spend for a swap
///         gift, the feed answer for a stock-paid one.
contract SwapGiftTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal stock;
    MockAggregator internal feed;
    MockUSDC internal usdc;
    MockSwapRouter internal router;

    address internal alice = makeAddr("alice");

    /// @dev Mock rate: one USDC raw unit ($0.000001) buys one 1e-raw stock
    ///      step, so $1 (1e6 raw USDC) buys one whole 18-dec stock unit.
    uint256 internal constant STOCK_PER_PAY = 1e12;
    uint256 internal constant AMOUNT_IN = 10e6; // $10 of USDC
    uint256 internal constant STOCK_OUT = 10e18;

    function setUp() public {
        escrow = new StonkGiftEscrow();
        stock = new MockB20("AAPLt", "AAPL", 18);
        feed = new MockAggregator(100e8, 8);
        usdc = new MockUSDC();
        router = new MockSwapRouter(STOCK_PER_PAY);

        escrow.setApprovedToken(address(stock), true, address(feed), bytes32(0));
        escrow.setPayToken(address(usdc), true);
        escrow.setSwapRouter(address(router), address(router));

        usdc.mint(alice, 1_000e6);
        stock.mint(alice, 1_000e18);
        stock.mint(address(router), 1_000e18);
        vm.startPrank(alice);
        usdc.approve(address(escrow), type(uint256).max);
        stock.approve(address(escrow), type(uint256).max);
        vm.stopPrank();
    }

    /// @dev Gift shape, as `depositGift` takes it; `amount` and
    ///      `maxCostBasisUSD` are ignored on the swap route.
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

    function _swapParams() internal view returns (StonkGiftEscrow.SwapParams memory) {
        return StonkGiftEscrow.SwapParams({
            tokenIn: address(usdc),
            amountIn: AMOUNT_IN,
            minStockOut: STOCK_OUT,
            fee: 3000,
            deadline: block.timestamp + 30 minutes
        });
    }

    /// @dev Id the next alice gift will receive, mirroring the nonce path.
    function _nextGiftId() internal view returns (bytes32) {
        return keccak256(abi.encode(address(escrow), block.chainid, alice, escrow.depositNonce(alice)));
    }

    /// @notice $10 of USDC becomes a $10-cost-basis gift holding the swapped stock.
    function test_swapGift_happyPath() public {
        uint256 aliceUsdcBefore = usdc.balanceOf(alice);

        bytes32 giftId = _nextGiftId();
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.GiftCreated(
            giftId,
            alice,
            HandleLib.hash("x", "whale"),
            address(stock),
            STOCK_OUT,
            AMOUNT_IN * 100, // 6-dec USDC rescaled to the 8-dec USD basis
            uint64(block.timestamp),
            uint64(block.timestamp),
            uint64(block.timestamp + 48 hours),
            uint8(StonkGiftEscrow.UnlockType.TIME),
            "x",
            "whale",
            "neon",
            "gm",
            address(usdc),
            AMOUNT_IN
        );
        vm.prank(alice);
        escrow.createGiftWithSwap(_giftParams(), _swapParams());

        // the escrow ends up holding stock only; the router keeps the USDC
        assertEq(usdc.balanceOf(alice), aliceUsdcBefore - AMOUNT_IN);
        assertEq(usdc.balanceOf(address(escrow)), 0, "escrow never holds pay tokens");
        assertEq(stock.balanceOf(address(escrow)), STOCK_OUT);

        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(gift.sender, alice);
        assertEq(gift.token, address(stock));
        assertEq(gift.amount, STOCK_OUT, "gift sized by the measured swap output");
        assertEq(gift.costBasisUSD, AMOUNT_IN * 100, "cost basis is the sender's real spend");
        assertEq(gift.priceUpdatedAt, block.timestamp, "basis captured at swap time");
        assertEq(uint8(gift.status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
    }

    /// @notice Router output below `minStockOut` reverts and moves nothing.
    function test_swapGift_revertsWhenOutputBelowMin() public {
        router.setSlippageBps(100); // 1% haircut: 9.9 stock < 10 floor
        uint256 aliceUsdcBefore = usdc.balanceOf(alice);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.SwapOutputTooLow.selector, 9.9e18, STOCK_OUT));
        escrow.createGiftWithSwap(_giftParams(), _swapParams());

        assertEq(usdc.balanceOf(alice), aliceUsdcBefore, "revert unwinds the pull");
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(stock.balanceOf(address(escrow)), 0);
    }

    /// @notice A deadline in the past reverts before any funds move.
    function test_swapGift_revertsOnExpiredDeadline() public {
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        s.deadline = block.timestamp - 1;
        uint256 aliceUsdcBefore = usdc.balanceOf(alice);

        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.SwapDeadlineExpired.selector);
        escrow.createGiftWithSwap(_giftParams(), s);

        assertEq(usdc.balanceOf(alice), aliceUsdcBefore);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    /// @notice A pay token the owner disabled (or never set) cannot fund a gift.
    function test_swapGift_revertsOnDisabledPayToken() public {
        escrow.setPayToken(address(usdc), false);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.PayTokenNotEnabled.selector, address(usdc)));
        escrow.createGiftWithSwap(_giftParams(), _swapParams());
    }

    /// @notice Paying with the stock token itself is not a swap.
    function test_swapGift_revertsWhenTokenInEqualsStock() public {
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        s.tokenIn = address(stock);

        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.SameTokenSwap.selector);
        escrow.createGiftWithSwap(_giftParams(), s);
    }

    /// @notice No router configured: the swap path refuses to trade.
    function test_swapGift_revertsWhenRouterUnset() public {
        StonkGiftEscrow bare = new StonkGiftEscrow();
        bare.setApprovedToken(address(stock), true, address(feed), bytes32(0));
        bare.setPayToken(address(usdc), true);

        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.SwapRouterNotSet.selector);
        bare.createGiftWithSwap(_giftParams(), _swapParams());
    }

    /// @notice Zero inputs are refused with named errors.
    function test_swapGift_revertsOnZeroInputs() public {
        StonkGiftEscrow.SwapParams memory s = _swapParams();
        s.amountIn = 0;
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.AmountZero.selector);
        escrow.createGiftWithSwap(_giftParams(), s);

        s = _swapParams();
        s.minStockOut = 0;
        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.MinStockOutZero.selector);
        escrow.createGiftWithSwap(_giftParams(), s);
    }

    /// @notice Pausing deposits blocks the swap route like the stock route.
    function test_swapGift_revertsWhenPaused() public {
        escrow.pause();

        vm.prank(alice);
        vm.expectRevert(StonkGiftErrors.DepositsPaused.selector);
        escrow.createGiftWithSwap(_giftParams(), _swapParams());
    }

    /// @notice A refund after expiry returns stock; the pay token never comes back.
    function test_swapGift_refundReturnsStockAndLeavesNoUsdc() public {
        bytes32 giftId = _nextGiftId();
        vm.prank(alice);
        escrow.createGiftWithSwap(_giftParams(), _swapParams());
        assertEq(usdc.balanceOf(address(escrow)), 0, "escrow holds no USDC to refund");

        vm.warp(block.timestamp + 49 hours);
        vm.prank(alice);
        escrow.refundExpiredGift(giftId);

        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(uint8(gift.status), uint8(StonkGiftEscrow.GiftStatus.REFUNDED));
        assertEq(stock.balanceOf(alice), 1_000e18 + STOCK_OUT, "refunded stock came from the router's inventory");
        assertEq(stock.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(alice), 1_000e6 - AMOUNT_IN, "USDC stays spent");
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    /// @notice The plain route still reports the feed answer as its cost basis,
    ///         and its event carries the zero pay-token marker.
    function test_stockPaidGift_reportsFeedCostBasis() public {
        StonkGiftEscrow.DepositParams memory p = _giftParams();
        p.amount = STOCK_OUT;

        bytes32 giftId = _nextGiftId();
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.GiftCreated(
            giftId,
            alice,
            HandleLib.hash("x", "whale"),
            address(stock),
            STOCK_OUT,
            100e8,
            uint64(block.timestamp),
            uint64(block.timestamp),
            uint64(block.timestamp + 48 hours),
            uint8(StonkGiftEscrow.UnlockType.TIME),
            "x",
            "whale",
            "neon",
            "gm",
            address(0),
            0
        );
        vm.prank(alice);
        escrow.depositGift(p);

        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(gift.costBasisUSD, 100e8, "stock-paid gifts keep the feed basis");
    }

    /// @notice A pay token can never be registered as gifteable stock.
    function test_registries_revertOnTokenRoleConflict() public {
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TokenRoleConflict.selector, address(usdc)));
        escrow.setApprovedToken(address(usdc), true, address(feed), bytes32(0));

        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.TokenRoleConflict.selector, address(stock)));
        escrow.setPayToken(address(stock), true);
    }
}
