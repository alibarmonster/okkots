# Base Mainnet Tokenized Stocks Reference (F7)

Canonical Base mainnet (`chainId = 8453`) addresses for wiring `StonkGiftEscrow`
against live Coinbase tokenized stocks (B20), Chainlink equity feeds, Circle
native USDC, and Uniswap v3.

## Addresses (`8453`)

| Component | Symbol / Role | Address | Notes |
| --- | --- | --- | --- |
| B20 Stock | `AAPLc` | `0xb200000000000000000000C2e324d24d7eEcd1fb` | 8 decimals, total-return `uiMultiplier()` |
| Chainlink Feed | `AAPL / USD` | `0x787f13dEa48Db0897CbCDD985de77809D837F988` | 8 decimals (`latestRoundData()`) |
| Chainlink Feed | `NVDA / USD` | `0x04689a41629776563E6822F76f2e57D148d28513` | 8 decimals (`latestRoundData()`) |
| Pay Token | `USDC` | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | 6 decimals, EIP-2612 `permit` |
| Uniswap v3 | `SwapRouter02` | `0x2626664c2603336E57B271c5C0b26F421741e481` | 0.3% `AAPLc/USDC` pool (`fee = 3000`) |
| Uniswap v3 | `QuoterV2` | `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a` | Pre-swap quote source |

- Public Coinbase Tokenized Stocks API (read-only, no key required):
  `https://api.coinbase.com/v1/tokenized-stocks`
- Constants live in `contracts/src/libraries/BaseMainnet.sol` and are wired by
  `contracts/script/DeployMainnet.s.sol`.

## Escrow Guard Model Verification

`StonkGiftEscrow` enforces four invariants on every approved B20 token:

1. **8-decimal raw custody (`decimals == 8`)**: `setApprovedToken` records the
   token's `decimals()` (8 on Coinbase B20 equities) and rejects `0` or `> 18`.
2. **Non-rebasing, no-outgoing-fee transfers**: `_pullExact` and `_payExact`
   measure the escrow and recipient `balanceOf` deltas and revert
   `AmountMismatch` / `TransferNotExact` on any discrepancy. Total-return
   corporate actions advance `IB20.uiMultiplier()` without shifting raw token
   balances, and `_mintReceipt` snapshots `toUIAmount(rawAmount)` rescaled to
   18 decimals onto the soulbound `StonkGiftNFT`.
3. **Transfer policy gate (`policyId`)**: `setApprovedToken` requires an
   existing policy on the token (or `bytes32(0)` for unrestricted), and
   `_payout` calls `policyExists` + `isAuthorized` before releasing shares.
4. **Permit-capable pay token**: `setPayToken` probes `IERC20Permit.permit`
   on `USDC` so both `createGiftWithSwap` and `createGiftWithSwapPermit`
   share one verified pay token.

## Fork Verification

Run the opt-in Base mainnet fork probe with a live Base RPC URL:

```bash
cd contracts
FOUNDRY_PROFILE=base B20_PROBE=true BASE_RPC_URL=https://mainnet.base.org \
  forge test --match-path test/fork/MainnetProbe.t.sol -vv
```

The plain-EVM control suite (`MainnetGuardModelControlTest`) in the same file
runs unconditionally under default `forge test`.
