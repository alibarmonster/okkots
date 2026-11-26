# StonkGift web

Next.js 15 App Router app for the three StonkGift surfaces — the gift page,
the claim flow, and the OBS overlay source — plus the creator dashboard that
reads the same portfolio data.

## Surfaces

| Route | Purpose |
| --- | --- |
| `/gift/[platform]/[handle]` | Viewer picks a token, amount (≤280-byte message, theme, unlock type), sees the cost basis from the feed price with a staleness badge, and deposits through the injected wallet with the Builder Code suffix on the call data. With `NEXT_PUBLIC_PAY_TOKEN_ADDRESS` set, the pay switch also offers USDC: `createGiftWithSwap` in one transaction, wallet-side `approve` → `exactInputSingle` → `depositGift`, or the gasless EIP-2612 permit + `SwapGiftAuth` route relayed through `POST /api/gift` — quoted up front with a slippage floor and a 30-second staleness gate. |
| `/claim/[giftId]` | The linked creator requests a signed voucher from `POST /api/claim`, then submits `claimGift` / `claimMilestoneGift` — through EIP-5792 `wallet_sendCalls` + `/api/paymaster` (ERC-7677) when configured and wallet-supported, else as a plain transaction with the visible fallback/no-paymaster notice. |
| `/receipt/[tokenId]` | Shareable on-chain receipt card with Open Graph SVG preview, Farcaster `fc:frame` embed metadata, and X + Farcaster share intents. |
| `/overlay/[platform]/[handle]` | Transparent 1920×1080 OBS browser source: total value, pending vs claimed, top gifter, last five gifts. Subscribes to the indexer's GraphQL WebSocket and reconnects with backoff. |
| `/dashboard?platform=…&handle=…` | Per-handle portfolio value, pending and claimed amounts, gifts received/sent, and the connected wallet's positions with refund actions that appear only after expiry. |

## Scripts

- `bun run dev` — dev server on http://localhost:3000
- `bun run build` — production build. On the 2 GB VM run
  `NODE_OPTIONS=--max-old-space-size=1536 bun run build`
- `npm start` — serve the production build
- `bun run test` — vitest, one run (plain `bun test` uses Bun's own runner and will fail: the suites are written for vitest)
- `bun run lint` — ESLint via `next lint`
- `bun run smoke` — end-to-end run against a fresh anvil: deploys the mock
  stack, gifts, signs a voucher, claims, and checks the overlay data path.
  Boots its own anvil on port 8545; exits non-zero on any failure.

## Environment

Copy `.env.example` to `.env` and fill in what you have. Every variable is
optional; the feature that needs it degrades with a visible notice in the UI
instead of silently pretending.

| Variable | Surface | Unset behaviour |
| --- | --- | --- |
| `NEXT_PUBLIC_RPC_URL` | all chain reads/writes | falls back to the public Base RPC; reads may be slower |
| `NEXT_PUBLIC_ESCROW_ADDRESS` | gift, claim, dashboard | gift form shows "chain not wired", claim and chain reads throw — deposits and claims cannot work |
| `NEXT_PUBLIC_BUILDER_CODE` | gift | deposit call data is sent unsuffixed |
| `NEXT_PUBLIC_PAY_TOKEN_ADDRESS` | gift | USDC pay option stays off, the form names this var |
| `NEXT_PUBLIC_SWAP_ROUTER_ADDRESS` | gift | "swap, then gift" route is off; the atomic route still works |
| `NEXT_PUBLIC_QUOTER_ADDRESS` | gift | quotes use the labelled mock rate (`NEXT_PUBLIC_MOCK_SWAP_RATE`, stock units per whole USD) |
| `NEXT_PUBLIC_MOCK_SWAP_RATE` | gift | no effect while the quoter is set; otherwise quoting names both vars instead of guessing a price |
| `RELAYER_PK` | gift | `POST /api/gift` answers 503 "gasless gift relayer not configured: set RELAYER_PK" |
| `NEXT_PUBLIC_SITE_URL` | receipt | share intents and `fc:frame` embeds omit the site origin |
| `NEXT_PUBLIC_PRIVY_APP_ID` | claim, dashboard | session falls back to the labelled dev session — no OAuth |
| `PRIVY_APP_SECRET` | claim API | `POST /api/claim` answers token-authenticated requests with 503 instead of silently downgrading them |
| `SIGNER_PK` | claim | `POST /api/claim` returns 503 "claim signer not configured"; no voucher, no claim |
| `CDP_PAYMASTER_URL` | claim | claims send a plain transaction with the visible "gas not sponsored — no paymaster configured" notice; `/api/paymaster` answers 503 |
| `CDP_PAYMASTER_POLICY_ID` | claim | the ERC-7677 proxy injects the policy id into every pm_* request server-side; without it the paymaster's own default policy (if any) applies |
| `NEXT_PUBLIC_INDEXER_HTTP` | dashboard, overlay data checks | dashboard shows "indexer not configured" instead of zeros |
| `NEXT_PUBLIC_INDEXER_WS` | overlay | overlay shows "indexer not configured" instead of a live portfolio |

The indexer endpoints point at the Envio HyperIndex in `backend/` (GraphQL
on port 8080 for `envio dev`). The whole local path — chain, deploy,
indexer, one gift, the indexer seeing it — is provable in one run with
`./scripts/demo-local.sh` at the repo root; `bun run check` in `backend/`
proves a live endpoint without the rest of the stack.

## What is stubbed without credentials

- **Dev session.** Without `NEXT_PUBLIC_PRIVY_APP_ID` identity is the
  routed `platform` + `handle`, labelled "dev session — no OAuth" so no
  one mistakes it for a verified login. With Privy configured the claim
  page logs in through Privy, reads the linked X/Twitch account and the
  embedded wallet from `lib/session`, and `POST /api/claim` verifies the
  access token with `@privy-io/server-auth` — identity and recipient come
  from the verified Privy record, never the request body.
- **No `SIGNER_PK`.** The voucher API refuses to sign, so the claim flow stops
  with a 503 rather than pretending.
- **No `CDP_PAYMASTER_URL`.** Claims still work as plain transactions from
  the claimer's own gas, with the "gas not sponsored" notice shown, and
  `/api/paymaster` answers 503. With it set, the proxy forwards only the
  ERC-7677 pair (`pm_getPaymasterStubData`, `pm_getPaymasterData`) plus
  the bundler methods a smart-account wallet needs, keeps the CDP URL
  (and its Client API Key) server-side, and injects
  `CDP_PAYMASTER_POLICY_ID` into every pm_* context — the caller cannot
  override it. CDP Portal's contract allowlist stays the primary spend
  guard; the end-to-end "fresh wallet, no ETH" Sepolia claim is the
  remaining online verification once a CDP key and a smart-account
  wallet are wired.
- **No indexer endpoints.** The overlay and dashboard say the indexer is
  missing instead of rendering zeros. The end-to-end path is still checkable
  via `bun run smoke`, which replays escrow logs through the indexer's own
  handlers in memory.
- **No pay token / quoter.** The gift form keeps its stock route and
  labels the USDC option off with the exact env var to set. With a pay
  token and `NEXT_PUBLIC_MOCK_SWAP_RATE` but no quoter, USDC quotes come
  from the mock rate and say so — the Base Sepolia stack matches it at
  rate `1` against the deployed 18-dec mock stock.
