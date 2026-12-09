// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {ISwapRouter} from "../interfaces/ISwapRouter.sol";

/// @title Testnet swap router and quoter that prices every stock from its own feed.
/// @notice Feeds are registered here separately from the escrow's own
///         `approvedToken` feeds; update both together or swap amounts and
///         cost basis drift apart. One contract plays both the Uniswap v3 `SwapRouter` call the escrow
///         makes (`exactInputSingle`) and the `QuoterV2` call the frontend makes
///         (`quoteExactInputSingle`), so the escrow's `setSwapRouter(r, r)` is
///         enough. `amountOut = amountIn * 10^stockDecimals * 10^feedDecimals /
///         (price * 10^payDecimals)`. Like `MockSwapRouter` it pulls the input
///         and pays the stock out of its own inventory, and enforces only
///         `amountOutMinimum`; deadline, fee and price limit are ignored.
contract MockPricedSwapRouter is ISwapRouter, Ownable {
    /// @notice Uniswap QuoterV2's single-hop quote request, field for field.
    struct QuoteExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint256 amountIn;
        uint24 fee;
        uint160 sqrtPriceLimitX96;
    }

    /// @notice The stock has no feed registered.
    error UnknownStock(address stock);

    /// @notice The stock's feed reports a zero or negative price.
    error NonPositivePrice(address stock);

    /// @notice The computed output is below `amountOutMinimum`.
    error TooLittleReceived(uint256 received, uint256 minimum);

    /// @notice Emitted when a stock's price feed is set.
    event FeedSet(address indexed stock, address indexed feed);

    /// @notice Price feed per stock token; zero when unknown.
    mapping(address => AggregatorV3Interface) public feeds;

    constructor() Ownable(msg.sender) {}

    /// @notice Registers (or replaces) the price feed for `stock`.
    function setFeed(address stock, address feed) external onlyOwner {
        feeds[stock] = AggregatorV3Interface(feed);
        emit FeedSet(stock, feed);
    }

    /// @notice QuoterV2 shape; view-like, declared nonpayable as the real one is.
    /// @return amountOut Stock raw units `amountIn` of `tokenIn` buys.
    function quoteExactInputSingle(QuoteExactInputSingleParams calldata params) external view returns (uint256 amountOut) {
        return _amountOut(params.tokenIn, params.tokenOut, params.amountIn);
    }

    /// @inheritdoc ISwapRouter
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut) {
        amountOut = _amountOut(params.tokenIn, params.tokenOut, params.amountIn);
        if (amountOut < params.amountOutMinimum) revert TooLittleReceived(amountOut, params.amountOutMinimum);
        IERC20(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn);
        IERC20(params.tokenOut).transfer(params.recipient, amountOut);
    }

    function _amountOut(address tokenIn, address stock, uint256 amountIn) internal view returns (uint256) {
        AggregatorV3Interface feed = feeds[stock];
        if (address(feed) == address(0)) revert UnknownStock(stock);
        (, int256 answer,,,) = feed.latestRoundData();
        if (answer <= 0) revert NonPositivePrice(stock);
        // casting to 'uint256' is safe because answer > 0 was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 price = uint256(answer);
        uint256 stockUnit = 10 ** uint256(IERC20Metadata(stock).decimals());
        uint256 feedUnit = 10 ** uint256(feed.decimals());
        uint256 payUnit = 10 ** uint256(IERC20Metadata(tokenIn).decimals());
        return amountIn * stockUnit * feedUnit / (price * payUnit);
    }
}
