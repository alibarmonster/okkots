// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Canonical Base mainnet (chain id 8453) addresses for F7.
/// @notice Pinned addresses from Base Tokenized Stocks, Chainlink Data Feeds,
///         Circle native USDC, and Uniswap v3 on Base mainnet.
library BaseMainnet {
    uint256 internal constant CHAIN_ID = 8453;

    /// @notice Coinbase Tokenized Apple (AAPLc), 8 decimals, B20 standard.
    address internal constant AAPLC = 0xb200000000000000000000C2e324d24d7eEcd1fb;

    /// @notice Chainlink AAPL / USD feed proxy on Base mainnet (8 decimals).
    address internal constant AAPLC_USD_FEED = 0x787f13dEa48Db0897CbCDD985de77809D837F988;

    /// @notice Chainlink NVDA / USD feed proxy on Base mainnet (8 decimals).
    address internal constant NVDAC_USD_FEED = 0x04689a41629776563E6822F76f2e57D148d28513;

    /// @notice Circle native USDC on Base mainnet (6 decimals, EIP-2612 permit).
    address internal constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;

    /// @notice Uniswap v3 SwapRouter02 on Base mainnet.
    address internal constant SWAP_ROUTER_02 = 0x2626664c2603336E57B271c5C0b26F421741e481;

    /// @notice Uniswap v3 QuoterV2 on Base mainnet.
    address internal constant QUOTER_V2 = 0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a;
}
