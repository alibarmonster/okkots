// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {ISwapRouter} from "../src/interfaces/ISwapRouter.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {MockPricedSwapRouter} from "../src/mocks/MockPricedSwapRouter.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";

/// @notice The per-stock priced mock router: amounts follow each stock's own
///         feed and decimals, the quoter view equals the swap output, and the
///         escrow settles a swap gift through it.
contract MockPricedSwapRouterTest is Test {
    MockPricedSwapRouter internal router;
    MockUSDC internal usdc;
    MockB20 internal aapl; // 18 decimals, $231.36
    MockB20 internal nvda; // 8 decimals, $144.28
    MockAggregator internal aaplFeed;
    MockAggregator internal nvdaFeed;

    address internal alice = makeAddr("alice");

    function setUp() public {
        router = new MockPricedSwapRouter();
        usdc = new MockUSDC();
        aapl = new MockB20("Mock Apple", "AAPLt", 18);
        nvda = new MockB20("Mock NVIDIA", "NVDAt", 8);
        aaplFeed = new MockAggregator(231.36e8, 8);
        nvdaFeed = new MockAggregator(144.28e8, 8);
        router.setFeed(address(aapl), address(aaplFeed));
        router.setFeed(address(nvda), address(nvdaFeed));
        aapl.mint(address(router), 1_000_000e18);
        nvda.mint(address(router), 1_000_000e8);
        usdc.mint(alice, 10_000e6);
        vm.prank(alice);
        usdc.approve(address(router), type(uint256).max);
    }

    function _params(address stock, uint256 amountIn, uint256 minOut)
        internal
        view
        returns (ISwapRouter.ExactInputSingleParams memory)
    {
        return ISwapRouter.ExactInputSingleParams({
            tokenIn: address(usdc),
            tokenOut: stock,
            fee: 3000,
            recipient: alice,
            deadline: block.timestamp + 1,
            amountIn: amountIn,
            amountOutMinimum: minOut,
            sqrtPriceLimitX96: 0
        });
    }

    function _quote(address stock, uint256 amountIn) internal view returns (uint256) {
        return router.quoteExactInputSingle(MockPricedSwapRouter.QuoteExactInputSingleParams(address(usdc), stock, amountIn, 3000, 0));
    }

    /// @notice $231.36 buys exactly one whole 18-decimal AAPLt at $231.36.
    function test_swap_18DecimalStockAtItsOwnPrice() public {
        vm.prank(alice);
        uint256 out = router.exactInputSingle(_params(address(aapl), 231.36e6, 1));
        assertEq(out, 1e18);
        assertEq(aapl.balanceOf(alice), 1e18);
        assertEq(usdc.balanceOf(address(router)), 231.36e6);
    }

    /// @notice $144.28 buys exactly one whole 8-decimal NVDAt; $72.14 buys half.
    function test_swap_8DecimalStockAtItsOwnPrice() public {
        vm.prank(alice);
        assertEq(router.exactInputSingle(_params(address(nvda), 144.28e6, 1)), 1e8);
        vm.prank(alice);
        assertEq(router.exactInputSingle(_params(address(nvda), 72.14e6, 1)), 0.5e8);
        assertEq(nvda.balanceOf(alice), 1.5e8);
    }

    /// @notice A re-priced feed changes the next swap.
    function test_swap_followsFeedUpdates() public {
        nvdaFeed.setAnswer(288.56e8);
        vm.prank(alice);
        assertEq(router.exactInputSingle(_params(address(nvda), 144.28e6, 1)), 0.5e8);
    }

    function test_quote_equalsSwapOutput() public {
        uint256 q = _quote(address(aapl), 10e6);
        vm.prank(alice);
        assertEq(router.exactInputSingle(_params(address(aapl), 10e6, 1)), q);
        q = _quote(address(nvda), 77e6);
        vm.prank(alice);
        assertEq(router.exactInputSingle(_params(address(nvda), 77e6, 1)), q);
    }

    function test_swap_unknownStockReverts() public {
        MockB20 other = new MockB20("x", "x", 18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockPricedSwapRouter.UnknownStock.selector, address(other)));
        router.exactInputSingle(_params(address(other), 1e6, 1));
        vm.expectRevert(abi.encodeWithSelector(MockPricedSwapRouter.UnknownStock.selector, address(other)));
        _quote(address(other), 1e6);
    }

    function test_swap_nonPositivePriceReverts() public {
        nvdaFeed.setAnswer(0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockPricedSwapRouter.NonPositivePrice.selector, address(nvda)));
        router.exactInputSingle(_params(address(nvda), 1e6, 1));
        nvdaFeed.setAnswer(-5);
        vm.expectRevert(abi.encodeWithSelector(MockPricedSwapRouter.NonPositivePrice.selector, address(nvda)));
        _quote(address(nvda), 1e6);
    }

    function test_swap_enforcesMinOut() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockPricedSwapRouter.TooLittleReceived.selector, 1e8, 1e8 + 1));
        router.exactInputSingle(_params(address(nvda), 144.28e6, 1e8 + 1));
    }

    function test_setFeed_onlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        router.setFeed(address(aapl), address(aaplFeed));
    }

    /// @notice A swap gift through the escrow settles with the priced amount.
    function test_escrow_swapGiftThroughPricedRouter() public {
        StonkGiftEscrow escrow = new StonkGiftEscrow();
        escrow.setApprovedToken(address(nvda), true, address(nvdaFeed), bytes32(0));
        escrow.setPayToken(address(usdc), true);
        escrow.setSwapRouter(address(router), address(router));
        vm.prank(alice);
        usdc.approve(address(escrow), type(uint256).max);

        uint256 expected = _quote(address(nvda), 144.28e6);
        assertEq(expected, 1e8);

        StonkGiftEscrow.DepositParams memory p = StonkGiftEscrow.DepositParams({
            token: address(nvda),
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
        StonkGiftEscrow.SwapParams memory s = StonkGiftEscrow.SwapParams({
            tokenIn: address(usdc),
            amountIn: 144.28e6,
            minStockOut: expected,
            fee: 3000,
            deadline: block.timestamp + 30 minutes
        });
        vm.prank(alice);
        escrow.createGiftWithSwap(p, s);
        assertEq(nvda.balanceOf(address(escrow)), 1e8);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }
}
