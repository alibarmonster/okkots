# okkots

**Gift a stock. Not a tip.** okkots lets a live-stream viewer send a creator a fractional tokenized stock
on Base instead of a tip that is spent and forgotten.

- **Live app:** <https://okkots.alibar.xyz> (Base Sepolia testnet)
- **Demo video (about 1 minute):** <https://youtu.be/RcnPoaFJOXc>
- **Track:** Base Stocks Maxxing Season, *Meme and Community Economies*

[![okkots demo video](https://img.youtube.com/vi/RcnPoaFJOXc/hqdefault.jpg)](https://youtu.be/RcnPoaFJOXc)

## The idea in 30 seconds

Leo tips Mia $5 on stream. The alert lasts ten seconds, the platform keeps up to 30% (YouTube Super Chat
pays creators 70%), and the rest becomes a burrito. The end.

With okkots, Leo picks a stock (say `AAPLt`), an amount, a message and a meme card theme. The gift is
held in an escrow contract on Base. Mia claims it with her email account and pays no gas. The gift pops
up on her stream overlay, adds to "chat's portfolio", and leaves her a collectible on-chain receipt. The
contract takes no cut, and if Mia never claims, Leo can take the gift back after it expires.

## Try it yourself (about 5 minutes)

Everything runs on Base Sepolia with mock stocks and test USDC. You need an email address, nothing else:
no wallet, no ETH.

1. Open <https://okkots.alibar.xyz/dashboard> and sign in with your email. An embedded wallet is created
   for you.
2. Press **Get 50 test USDC** in the wallet card (once per account).
3. Register a username. It is written to the on-chain `OkkotsNames` registry; the relayer pays the gas.
4. Open `https://okkots.alibar.xyz/<username>`, your gift page. Pick one of the 13 stocks, an amount, a card
   theme and a message, then send. You can gift your own username, or use a second email in another
   browser to play the viewer.
5. Open `https://okkots.alibar.xyz/overlay/okkots/<username>` in a tab first if you want to see the live
   alert land. This is the page a streamer adds to OBS as a browser source.
6. Back on the dashboard, the gift appears under **Incoming gifts**. Press **Claim** and confirm on the
   claim page: the shares move to your wallet with no gas, and a receipt NFT is minted. The gift row then
   links to its **Receipt** share page.

## From the video to the code

Each scene of the demo maps to working code in this repo.

| In the video | What runs | Where |
| --- | --- | --- |
| Leo picks `AAPLt`, `$5` and a message on Mia's page | Gift page with stock picker, wishlist preselect, meme themes, live quote | `frontend/app/[handle]`, `frontend/components/ui/gift-widget/` |
| He pays in USDC | Gasless EIP-2612 permit relayed by the server, USDC swapped to the stock inside the escrow | `POST /api/gift`, `createGiftWithSwapPermit` in `contracts/src/StonkGiftEscrow.sol` |
| The coin hops into the vault | Escrow holds the shares with message, theme, cost basis (priced from a Chainlink-style feed) and unlock condition | `depositGift`, `createGiftWithSwap` |
| Mia claims with her email, "no gas fees" | Privy email account, server-signed EIP-712 voucher, relayed claim | `/claim/[giftId]`, `POST /api/claim`, `claimGift` |
| The alert slams onto the stream, "chat's portfolio" grows | Envio indexer streams escrow events over GraphQL WebSocket to a transparent OBS overlay | `backend/`, `/overlay/okkots/[handle]`, `frontend/components/OverlayFeed.tsx` |
| "0% contract cut" | The escrow charges no platform fee | `contracts/src/StonkGiftEscrow.sol` |
| The coin boomerangs back to Leo | Sender refund after expiry | `refundExpiredGift` |
| Mia pins the receipt to her wall | Soulbound on-chain SVG receipt, share page with OG image, X and Farcaster share links | `contracts/src/StonkGiftNFT.sol`, `/receipt/[tokenId]` |

Built but not in the video:

- **Shared pots with community resolution.** Up to 8 viewers co-fund one milestone gift. Anyone can propose
  that the milestone was met; contributors can dispute it with a bond during a challenge window; an
  undisputed proposal pays out without a signer. See `createPot`, `proposePotMilestone`,
  `disputePotMilestone` and the `/claim/pot/[potId]` page. The app has no screen to create a pot yet.
- **Top gifters leaderboard** on the gift page and the overlay.
- **Stock wishlist:** the creator names the stock they want and the gift page preselects it.
- **Meme card themes** ("diamond hands", "to the moon", or your own) that colour the receipt.
- **Timelocked signer rotation**, so the trusted signer cannot be swapped instantly.

[`FEATURES.md`](FEATURES.md) has the design and test notes for each of these.

## How it works

```mermaid
flowchart LR
  V[Viewer] -->|email sign-in, pays USDC or stock| W[Web app<br/>Next.js on Base Sepolia]
  W -->|relayed permit + swap| E[StonkGiftEscrow]
  E -->|GiftCreated, GiftClaimed ...| I[Envio indexer]
  I -->|GraphQL WebSocket| O[OBS overlay]
  I --> D[Creator dashboard]
  C[Creator] -->|email sign-in, claim| W
  W -->|signed voucher, relayed| E
  E -->|shares| C
  E -->|mint| N[StonkGiftNFT receipt]
```

| Path | Purpose |
| --- | --- |
| `contracts/` | Escrow vault, receipt NFT, `OkkotsNames` username registry, mock stocks, feeds and swap router, Foundry tests |
| `backend/` | Envio HyperIndex indexer feeding the dashboard, leaderboard and overlay |
| `frontend/` | Gift page, claim flow, creator dashboard, OBS overlay, relayer API routes |

## Deployed on Base Sepolia (chain id 84532)

| Contract | Address |
| --- | --- |
| `StonkGiftEscrow` | [`0xa5ED6FfB2AE590368D2B0bEF6560a83066A3CC0F`](https://sepolia.basescan.org/address/0xa5ED6FfB2AE590368D2B0bEF6560a83066A3CC0F) |
| `StonkGiftNFT` (receipts) | [`0x95549db5d189C629D3Bb85f15633F76290d6F8dD`](https://sepolia.basescan.org/address/0x95549db5d189C629D3Bb85f15633F76290d6F8dD) |
| `OkkotsNames` (usernames) | [`0xa0F8Cf19Ee3568FB738C310f699c04226e72b3bb`](https://sepolia.basescan.org/address/0xa0F8Cf19Ee3568FB738C310f699c04226e72b3bb) |
| `MockUSDC` (pay token) | [`0xddBEDD17760745C709085F97d3F3240531AD187a`](https://sepolia.basescan.org/address/0xddBEDD17760745C709085F97d3F3240531AD187a) |
| `MockPricedSwapRouter` (router and quoter) | [`0xd57A5748999B1490d611172A0Ba05c7CbcF44Be1`](https://sepolia.basescan.org/address/0xd57A5748999B1490d611172A0Ba05c7CbcF44Be1) |
| `AAPLt` (first mock stock) | [`0x132E7Db4957174270A4f6f3201cB5857B085970A`](https://sepolia.basescan.org/address/0x132E7Db4957174270A4f6f3201cB5857B085970A) |

All 13 mock stocks (`AAPLt`, `NVDAt`, `MSFTt`, `GOOGLt`, `METAt`, `NFLXt`, `COINt`, `PYPLt`, `SPOTt`, `SHOPt`,
`ABNBt`, `ADBEt`, `CRMt`) and their price feeds are listed in
[`deployments/base-sepolia.json`](deployments/base-sepolia.json).

For Base mainnet, [`MAINNET.md`](MAINNET.md) lists the real Coinbase tokenized stock (B20), Chainlink, USDC
and Uniswap v3 addresses the escrow is built against, and `contracts/script/DeployMainnet.s.sol` wires them.
The escrow checks B20 decimals, transfer policies and exact balance deltas on every transfer.

## Honest notes

- Testnet only: the stocks are mocks with mock price feeds. Nothing here is investment advice, and
  receipts state cost basis and shares only, never a claim on the company.
- "No cut" means the contract charges no fee. The USDC route on mainnet would still pay the Uniswap pool fee.
- The overlay and the dashboard total show the **deposit cost basis**, not live market value.
- Refunds need the sender to send a transaction, so they show for injected wallets only. Email accounts
  hold no ETH.
- Every okkots transaction (gifts, claims, refunds, pots, username registration, profile, faucet, wishlist)
  carries the Base Builder Code `bc_oj9xu8fw` as an ERC-8021 calldata suffix, so the activity is credited
  to okkots. Contracts ignore the suffix. Token approvals and swaps sent straight to the token or router
  stay plain.
- Claims are relayed by the okkots server. Claims through a CDP paymaster are supported but need a CDP key.
- Without credentials the app says what is missing (for example "indexer not configured") instead of
  showing zeros.

## Built during the quest

All of this repo was written during the quest period: the first commit is on 2026-11-19, and the git
history shows every step.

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
public anvil private key: test-only, never use it on a real network.

The local stack has no Privy and no `OkkotsNames` contract, so email sign-in and `/<username>`
registration only work on Base Sepolia (use the live app). Locally you can open `/claim/<giftId>` and use
`/overlay/okkots/<username>` as an OBS browser source. Gas sponsorship stays off until `CDP_PAYMASTER_URL`
is set (the claim page says so), and the overlay reports a missing indexer instead of showing zeros.

Tests:

```bash
cd contracts && forge test          # 170 passing, 2 opt-in skips (mainnet fork probe)
cd backend  && bun run test         # indexer handlers and schema
cd frontend && bun run test         # 376 tests: money formatting, vouchers, gift widget, overlay, dashboard
```

`frontend/README.md` lists every route, script and environment variable.

## Deploying to Base Sepolia

`./scripts/deploy-testnet.sh` runs `contracts/script/DeployTestnet.s.sol`: the mock stock, a feed, `MockUSDC`,
the swap router, the escrow and the receipt NFT, wired together. It reads `DEPLOYER_PK`, `SIGNER_PK` and
`BASE_SEPOLIA_RPC_URL` from `.env`, refuses to broadcast while the deployer holds under 0.001 ETH, and is
pinned to chain id 84532 so it can never land on Base mainnet. It writes every address plus `startBlock` and
`chainId` to `deployments/base-sepolia.json`, then runs `scripts/sync-deployment.mjs` to update `.env`
(secrets kept), `frontend/lib/deployment.json`, `backend/config.yaml` and `backend/config.hosted.yaml`.
`bun run sync:deployment` from `frontend/` or `backend/` re-syncs from the sheet at any time.

`./scripts/check-testnet.sh` then checks the wiring on chain, one line per assertion (escrow has code, stock
approved, USDC enabled as pay token, router and signer match), and exits non-zero on the first mismatch.

### Mock stocks

`./scripts/deploy-stocks.sh` (run by the escrow owner) deploys the twelve stocks after `AAPLt`, each a
`MockB20` with its own 8-decimal `MockAggregator` feed, approves them on the escrow, and swaps in
`MockPricedSwapRouter`: one contract that is both the router and the QuoterV2 stand-in, pricing every USDC to
stock swap from that stock's own feed and decimals. It funds the router with 1,000,000 of each stock,
re-prices `AAPLt` to $231.36, and writes a `stocks` array plus the new `swapRouter` and `quoter` into the
deployment sheet.

Mock feeds never update themselves, so run `./scripts/bump-feeds.sh` now and then: it sets `updatedAt` on
every feed to the latest block time. A stale feed blocks only stock-paid gifts and pot contributions; USDC
gifts use the pay amount as cost basis. The live `maxPriceAge` is 14 days (the contract default is 24 hours).

`deploy-stocks.sh` refuses to run again once the sheet has `stocks` (set `FORCE_STOCKS=true` to override),
writes the sheet only after a real broadcast, and uses `--slow`. If a broadcast stops part-way, resume it with
`forge script script/DeployStocks.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL" --resume` from `contracts/`, then
`bun run sync:deployment`. To top up the router's inventory, the deployer calls `MockB20.mint(router, amount)`.

## Conventions

- Commits: imperative subject, no attribution trailers, no assistant references.
- Every behaviour change ships with a runnable check and a doc update.
- Contracts, indexer and web stay separate packages with explicit interfaces.
