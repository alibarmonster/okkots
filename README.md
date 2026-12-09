# okkots

Infrastructure for gifting tokenized equities to live-stream creators on Base.

A viewer sends a fractional share (`dNVDA`, `dAAPL`, `SPY.d`, `USFR.d`) to a streamer by
okkots username. The gift is held in an escrow vault as a programmable card — message, theme, cost basis and
unlock condition — and on claim it releases the shares and mints a collectible receipt. Everything the
audience has gifted aggregates into a live portfolio rendered as a stream overlay.

## Components

| Path | Purpose |
| --- | --- |
| `contracts/` | Escrow vault, memorabilia token, Foundry tests |
| `backend/` | Event indexer feeding the overlay in real time |
| `frontend/` | Viewer app, creator dashboard, OBS browser source |

The Stocks Maxxing feature plan — optimistic milestone resolution, the
meme/community surfaces and their implementation notes — lives in
[`FEATURES.md`](FEATURES.md).

## Surfaces

The web app serves the surfaces below; see `frontend/README.md` for routes, scripts and env vars.

- Accounts are email sign-ins (Privy) with an embedded wallet; there is no X or Twitch login.
- Usernames live on chain in `OkkotsNames` (Base Sepolia:
  `0xa0F8Cf19Ee3568FB738C310f699c04226e72b3bb`). Registration and gift claims are gasless for the
  user: the relayer submits them (`/api/register`, `/api/claim`).
- New accounts can get $50 of test mockUSDC once from the faucet (`/api/faucet`).
- `/[username]` — the creator's gift page. A signed-in viewer pays from their account; a signed-out
  viewer pays by QR code or wallet deep links. USDC gifts go through the swap route or the gasless
  EIP-2612 permit relay (`POST /api/gift`).
- `/dashboard` — creator studio: register a username, profile, incoming gifts.
- `/claim/[giftId]` — the creator claims through a signed voucher, relayed gaslessly. Only the
  owner of the gift's username can claim it.
- `/receipt/[tokenId]` — shareable on-chain SVG receipt with OG preview,
  Farcaster `fc:frame` embed metadata, and X + Farcaster share links.
- `/overlay/okkots/[username]` — a transparent OBS browser source with the live portfolio,
  pending and claimed counted separately. Other platforms 404.

Without credentials the app stays honest: unsigned claims refuse with a 503 and a missing indexer
surfaces its own notice instead of zeros.

## Run it locally

Prerequisites: [Foundry](https://book.getfoundry.sh/getting-started/installation) (`forge`, `anvil`)
and [Bun](https://bun.sh). No wallet, no RPC key, no account needed.

```bash
git clone --recurse-submodules git@github.com:alibarmonster/okkots.git
cd okkots
./scripts/dev-local.sh          # anvil on :8545, mocks + escrow deployed, app on :3005
```

The script deploys `MockB20` (`AAPLt`, 18 decimals), a $100.00 feed, the escrow and the receipt
contract to a local chain with id 84532, writes `frontend/.env.local`, and starts the app. It prints
the funded test account and the `cast` line that mints test stock to any address.

Wallet setup for the local chain: RPC `http://127.0.0.1:8545`, chain id `84532`. The script prints a
public anvil private key — test-only, never use it on a real network.

The local stack has no Privy and no `OkkotsNames` contract, so email sign-in and `/<username>`
registration only work on Base Sepolia (for example a preview deploy). Locally you can open
`/claim/<giftId>` and use `/overlay/okkots/<username>` as an OBS browser source. Gas sponsorship stays off until
`CDP_PAYMASTER_URL` is set (the claim page says so), and the overlay reports a missing indexer instead
of showing zeros.

Verification:

```bash
cd contracts && forge test          # 139 passing, 2 opt-in skips
cd backend  && bun run test         # indexer handlers and schema
cd frontend && bun run test         # money formatting, voucher, overlay
```

## Testnet

The mock stack can also run for real on Base Sepolia: `contracts/script/DeployTestnet.s.sol` deploys
the 18-dec mock stock, a $100.00 feed, `MockUSDC`, the fixed-rate `MockSwapRouter` (one stock unit per
dollar), the escrow and the receipt NFT, wires the approved stock, the USDC pay token, the router and
the trusted signer, funds the router's stock inventory, and writes every address plus the chain id to
`deployments/base-sepolia.json`. The script is pinned to chain id 84532, so a mistaken RPC can never
land the mock stack on Base mainnet.

Run it with `./scripts/deploy-testnet.sh` (or `./scripts/deploy-mainnet.sh` for Base mainnet). It reads `DEPLOYER_PK`, `SIGNER_PK` and
`BASE_SEPOLIA_RPC_URL` from `.env`, refuses to broadcast while the deployer holds under 0.001 ETH
with `deployer needs sepolia eth: fund <address>`, records every address plus `startBlock` and `chainId` to
`deployments/base-sepolia.json`, and immediately runs `scripts/sync-deployment.mjs` to update `.env`
(preserving secrets), `frontend/lib/deployment.json`, `backend/config.yaml`, and `backend/config.hosted.yaml`.
Re-running `bun run sync:deployment` from `frontend/` or `backend/` re-syncs from that deployment sheet anytime.

After deploying, verify the wiring with `./scripts/check-testnet.sh`: it reads the JSON sheet and
prints one line per on-chain assertion — the escrow has code, the stock is approved, USDC is an
enabled pay token, the router matches, the signer matches — exiting non-zero on the first mismatch.
A USDC-paid gift through the router then costs the sender exactly what the receipt shows, while the
plain stock-paid route keeps quoting the feed.

### Mock stocks

Base Sepolia carries 13 mock B20 stocks: the original `AAPLt` plus `NVDAt`, `MSFTt`, `GOOGLt`, `METAt`,
`NFLXt`, `COINt`, `PYPLt`, `SPOTt`, `SHOPt`, `ABNBt`, `ADBEt` and `CRMt`, each a `MockB20` with its own
8-decimal `MockAggregator` feed. `./scripts/deploy-stocks.sh` (run by the escrow owner) deploys the twelve
new ones, approves them on the escrow, and swaps in `MockPricedSwapRouter`: one contract that is both the
router and the QuoterV2 stand-in (`setSwapRouter(router, router)`), pricing every USDC to stock swap from
that stock's own feed and decimals instead of the old single fixed rate. It funds the router with
1,000,000 of each stock, re-prices `AAPLt` to $231.36, and writes a `stocks` array plus the new
`swapRouter`/`quoter` into `deployments/base-sepolia.json`; `sync-deployment.mjs` carries them to the
frontend, which then offers every stock with its logo and quotes through the quoter.

Mock feeds never update themselves, so run `./scripts/bump-feeds.sh` now and then: it sets `updatedAt` on every
feed in the sheet to the latest block time. A stale feed blocks only stock-paid gifts and pot contributions; USDC
gifts use the pay amount as cost basis. The live `maxPriceAge` is 14 days (the contract default is 24 hours).

`deploy-stocks.sh` refuses to run again once the sheet has `stocks` (set `FORCE_STOCKS=true` to override), writes
the sheet only after a real broadcast, and uses `--slow`; if a broadcast stops part-way, recover it with
`forge script script/DeployStocks.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL" --resume` from `contracts/`, then
`bun run sync:deployment`. To top up the router's inventory, the deployer calls `MockB20.mint(router, amount)`.

## Status

Contracts, indexer and web implemented. See [`MAINNET.md`](MAINNET.md) and
`contracts/script/DeployMainnet.s.sol` for Base mainnet (`8453`) tokenized
stock addresses and guard-model verification. Identity is email sign-in through Privy; live CDP Sepolia sponsorship and
Privy/Envio cloud deployment require production credentials.

## Conventions

- Commits: imperative subject, no attribution trailers, no assistant references.
- Every behaviour change ships with a runnable check and a doc update.
- Contracts, indexer and web stay separate packages with explicit interfaces.
