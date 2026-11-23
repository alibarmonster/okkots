// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ISwapRouter} from "../interfaces/ISwapRouter.sol";

/// @title Testnet stand-in for the Uniswap v3 SwapRouter.
/// @notice Swaps at a fixed whole-token rate with an optional slippage
///         haircut, so tests can drive both the happy path and the
///         escrow's `SwapOutputTooLow` guard. Pulls the full input from
///         the caller and pays stock out of its own inventory: the
///         escrow measures the receipt by balance delta, so no other
///         Uniswap rule (deadline, pool, `amountOutMinimum`) is enforced.
contract MockSwapRouter is ISwapRouter {
    /// @notice Stock raw units paid per one pay-token raw unit in.
    uint256 public stockPerPay;

    /// @notice Basis points removed from the computed output.
    uint256 public slippageBps;

    /// @param stockPerPay_ Initial fixed rate; see `stockPerPay`.
    constructor(uint256 stockPerPay_) {
        stockPerPay = stockPerPay_;
    }

    /// @notice Overwrites the fixed rate.
    /// @param stockPerPay_ New stock raw units per pay raw unit.
    function setRate(uint256 stockPerPay_) external {
        // no event: mock-only knob, nothing subscribes to it
        // forge-lint: disable-next-line(missing-events-arithmetic)
        stockPerPay = stockPerPay_;
    }

    /// @notice Overwrites the slippage haircut.
    /// @param bps Basis points removed from the computed output.
    function setSlippageBps(uint256 bps) external {
        // no event: mock-only knob, nothing subscribes to it
        // forge-lint: disable-next-line(missing-events-arithmetic)
        slippageBps = bps;
    }

    /// @inheritdoc ISwapRouter
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut) {
        IERC20(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn);
        amountOut = params.amountIn * stockPerPay;
        if (slippageBps > 0) {
            amountOut -= amountOut * slippageBps / 10_000;
        }
        IERC20(params.tokenOut).transfer(params.recipient, amountOut);
    }
}
