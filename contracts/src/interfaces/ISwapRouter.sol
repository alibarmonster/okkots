// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Minimal slice of the Uniswap v3 SwapRouter the escrow calls.
/// @notice Only `exactInputSingle` is modelled, with Uniswap's own field
///         order, so the live router and the testnet mock both satisfy
///         this interface unchanged. The quoter sits at its own address
///         and is never called by the escrow — it exists for the
///         frontend's pre-swap quotes.
interface ISwapRouter {
    /// @notice One exact-input single-hop swap request.
    /// @param tokenIn Token sold; an escrow-enabled payment token.
    /// @param tokenOut Token bought; an escrow-approved stock token.
    /// @param fee Uniswap v3 pool fee tier for the pair.
    /// @param recipient Receiver of the bought tokens; the escrow.
    /// @param deadline Latest acceptable execution time.
    /// @param amountIn Raw units of `tokenIn` to sell.
    /// @param amountOutMinimum Floor on the bought units; the escrow also
    ///        re-checks its own balance delta, so a mock that ignores this
    ///        field still cannot settle short.
    /// @param sqrtPriceLimitX96 Optional price limit; the escrow passes zero.
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    /// @notice Swaps exactly `amountIn` of `tokenIn` for `tokenOut`.
    /// @param params Swap request; see `ExactInputSingleParams`.
    /// @return amountOut Router-reported output; the escrow measures the
    ///         actual receipt by balance delta regardless.
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}
