# Stocks Maxxing build plan

Feature plan for the [Base Stocks Maxxing Season](https://www.base.org/stocksmaxxing)
"Meme and Community Economies" track. Quest period: Nov 5 – Dec 12, 2026.
Rules allow Base testnet submissions explicitly (`Official Rules` §5: *"Testnet
Submissions will not be judged less favorably"*), so the demo target stays
Base Sepolia (chain id 84532).

Track brief: *"Build new ways to organize memes and communities around
tokenized equities."*

Conventions this plan follows (from `README.md`): every behaviour change ships
with a runnable check and a doc update; contracts, indexer and web stay
separate packages with explicit interfaces.

---

## Where the product stands

Shipped and tested (`forge test` — 104 passing, indexer and web tested):

- Gift deposit of a B20 stock by okkots username (on-chain `OkkotsNames` registry, email accounts), cost basis captured from a
  Chainlink feed, unlock by TIME (EIP-712 voucher, gasless claim possible) or
  MILESTONE (trusted signer attests).
- Shared pots: up to 8 contributors co-fund one milestone gift, amount-weighted
  cost basis, per-contributor self-serve refunds.
- USDC → stock swap route through Uniswap v3 with balance-delta accounting.
- Soulbound on-chain SVG receipt NFT minted at claim.
- Email accounts (Privy, embedded wallet) and an on-chain username registry,
  `OkkotsNames` (Base Sepolia `0xa0F8Cf19Ee3568FB738C310f699c04226e72b3bb`);
  registration and claims are gasless through the relayer. A one-time $50
  test-mockUSDC faucet funds new accounts. Gift pages live at `/<username>`
  (account pay, or QR / wallet links when signed out); the overlay is
  `/overlay/okkots/<username>`.
- Envio indexer (`backend/`) feeding `/[username]`, `/claim` and the OBS overlay.

Known gaps this plan closes:

1. MILESTONE trust is a single signer — no way for a community to dispute a
   false attestation short of waiting out the gift expiry.
2. Sensitive admin params (`trustedSigner`, feeds, router) rotate instantly.
3. The "meme" half of the track has no surface yet: nothing shareable,
   no social proof, no leaderboard.

Priorities below are ordered by demo impact per day of work.

---

## P0 — Contract integrity (ship first, small diffs)

### F1. Optimistic milestone resolution for pots — **IMPLEMENTED**

**What.** A pot's milestone can be settled by the community instead of only by
the trusted signer: anyone *proposes* the milestone with a proof URI and a
frozen payout recipient, live contributors can *dispute* during a challenge
window by staking a bond, and an undisputed proposal finalizes into an
unsigned payout. The trusted signer remains the arbiter of disputed cases —
no new jury contract.

**Why.** Pots are the communal product and the best demo story: "eight viewers
co-funded a gift and can veto a false claim" is exactly community economics
around tokenized equity. Directly adapted from jagomoko's
`OptimisticResolver` (propose → challenge → finalize) with the Jury leg
replaced by the existing signer, keeping the attack surface small.

**As built** (`contracts/src/StonkGiftEscrow.sol`, errors in
`StonkGiftErrors.sol`):

```
enum MilestoneStage { NONE, PROPOSED, DISPUTED, RESOLVED, REJECTED }

struct PotMilestone {
    MilestoneStage stage;
    address proposer;
    address recipient;   // frozen at propose: the unsigned claim has no voucher
    address disputer;
    uint64 proposedAt;
    uint256 bond;        // in the pot's own token
    string proofURI;
}

function proposePotMilestone(bytes32 potId, address recipient, string proofURI)
    // pot PENDING, now < expiry, recipient != 0, stage NONE
    // permissionless: a proposal moves nothing and cannot finalize early

function disputePotMilestone(bytes32 potId)
    // live contributor only (amount > 0), stage PROPOSED, inside the window
    // bond = 1% of pot.total, pulled in the pot's token (proportional by
    // design: dust cannot cheap-grief a large pot, small pots stay
    // whistleblower-friendly); stage flips before the pull

function finalizePotMilestone(bytes32 potId)
    // stage PROPOSED and now >= proposedAt + challengeWindow -> RESOLVED

function claimResolvedPot(bytes32 potId)
    // separate unsigned entry point (NOT a relaxed claimPot): pays the
    // recipient frozen at proposal time, same expiry and policy gates and
    // receipt mint as the voucher path

function rejectPotMilestone(bytes32 potId, PotRejectionAuth auth, bytes sig)
    // signer voucher with its own typehash (no replay as a claim);
    // stage DISPUTED -> REJECTED, bond refunded to the disputer in full,
    // pot stays PENDING so contributors refund their own stakes

function claimPot(...)   // voucher path, unchanged interface
    // on a DISPUTED pot the signed claim is the signer upholding the
    // milestone: the bond folds into the payout; the receipt's weighted
    // basis is captured before the bond joins, so it is never diluted

function reclaimExpiredDisputeBond(bytes32 potId)
    // expiry escape: a DISPUTED pot whose signer never ruled must not
    // confiscate the disputer's stake — after pot.expiry the bond is
    // reclaimable directly, stage stays DISPUTED, event
    // PotDisputeBondReclaimed
```

- `challengeWindow` is owner-set (`setChallengeWindow`, event
  `ChallengeWindowSet`), default 30 minutes — stream-paced.
- No changes to gifts: single-recipient gifts keep the voucher path; the
  signer-backed route is the fast path for creators who want it.

**Events** (indexer follows): `PotMilestoneProposed(potId, proposer, recipient,
proofURI, challengeDeadline)`, `PotMilestoneDisputed(potId, disputer, bond)`,
`PotMilestoneResolved(potId)`, `PotMilestoneRejected(potId, disputer, bond)`.

**Events** (indexer follows): `PotMilestoneProposed(potId, proposer, proofURI,
challengeDeadline)`, `PotMilestoneDisputed(potId, disputer)`,
`PotMilestoneResolved(potId, bySigner)`.

**Tests** (`contracts/test/`):

- extend `Pots.t.sol` / `ClaimMilestone.t.sol`: propose→finalize→claim without
  a signature; dispute freezes the unsigned path; contributor-only dispute;
  window boundary (one second before/after); dispute then signed claim still
  works; staged replay can never double-claim.
- bond tests: upheld milestone folds the bond into the payout; rejected
  milestone refunds the disputer in full; a dust contributor pays the full
  proportional bond; a refunded contributor can no longer dispute.
- still open: none on the contract side — `AdversarialInvariant.t.sol` now
  fuzzes propose/dispute/finalize/claimResolved/reject/reclaim (16 actions)
  and the custody invariant tracks outstanding dispute bonds alongside gift
  and pot liabilities; the no-double-settle invariant covers the unsigned
  payout path too.

**Shipped:** contract + `contracts/test/PotMilestone.t.sol` (12 cases), and
the indexer side — `PotMilestoneEntity` in `backend/schema.graphql`, five
stage-guarded handlers in `backend/src/handlers/Pots.ts` (including the
expiry bond reclaim), event registrations and config signatures, plus
`backend/test/pot-milestones.test.ts` (5 cases).
An upheld claim's folded bond arrives inside `PotClaimed.total`, so pot
arithmetic needed no changes.
The claim surface is now shipped too: `/claim/pot/[potId]` reads the pot
and its milestone from the indexer (the escrow has no pot view), renders
the stage badge — proposed with the live challenge window countdown,
disputed with the bond and the signer-ruling note, finalized with the
frozen payout recipient, rejected with the refund hint — and drives the
two permissionless lifecycle calls (`finalizePotMilestone`,
`claimResolvedPot`) through the wallet. PortfolioTable links every pot
position to it. Tests in `frontend/test/pot-claim.test.tsx` (6 cases)
and the portfolio link case.
Still open: the signed fast path (`claimPot` through the voucher API) —
the unsigned finalized path covers the demo flow end to end, and a
voucher-signing API for pots is operator tooling, not protocol surface.

### F2. Timelocked signer rotation — **IMPLEMENTED**

**What.** `setTrustedSigner` becomes two-step with a delay: owner queues a
pending signer, anyone can apply it after `SIGNER_CHANGE_DELAY` (24 h).

**Why.** Instant rotation of the address that authorizes every payout is the
one administrative key that can rug pending gifts. A queued window gives
auditors and the frontend time to surface a change. Same pattern the repo
already uses (`Ownable2Step`) and jagomoko uses for split changes
(`SPLIT_DELAY = 1 days`).

**Contract changes:**

```
address public pendingSigner;
uint64  public signerChangeAt;
uint256 public constant SIGNER_CHANGE_DELAY = 1 days;

function setTrustedSigner(address signer) external onlyOwner
    // queues: pendingSigner = signer, signerChangeAt = now + delay
    // bootstrap exception: the FIRST signer applies immediately, so fresh
    // deployments and test setups are unchanged; only rotations queue
    // zero address reverts SignerZero

function applyTrustedSigner() external
    // permissionless; now >= signerChangeAt, else SignerChangeTooEarly
    // nothing queued reverts NoPendingSignerChange
```

`TrustedSignerChanged` moves to the apply step (and the bootstrap set); new
event `TrustedSignerQueued(signer, effectiveAt)`. During the delay the current
signer keeps authorizing claims. Frontend claim page already reads
`trustedSigner` — no change needed; indexer logs the queue event.

**Shipped:** contract + `Admin.t.sol` cases — queue then apply rotates
signatures, apply-too-early reverts, old signer still valid during the delay,
second queue overwrites the first, zero-address queue reverts, empty queue
reverts, `setChallengeWindow` owner-only.

---

## P1 — Meme and community surfaces (the track)

### F3. Gifter leaderboard — **IMPLEMENTED**

**What.** "Top gifters" per streamer handle — on the gift page (social proof
before you gift) and on the overlay (live FOMO during stream). Ranked by
lifetime total deposit cost basis.

**Shipped.** No contract change.

- `backend/schema.graphql`: `GifterStats` keyed
  `{handleHash}-{token}-{sender}` — `giftCount`, `rawTotal`,
  `costBasisUSDTotal`, `lastActivityAt`. One shared
  `applyGifterDelta` (`backend/src/handlers/GifterStats.ts`) credits on
  `GiftCreated` / `PotContributed` and debits exactly on both refunds;
  pot contributions never move `giftCount`.
- `frontend/lib/escrow.ts`: `readTopGifters(handleHash, first)` ranks rows
  client-side (no ordering syntax beyond the proven filter shape).
- `frontend/components/TopGifters.tsx` on `/[username]`,
  honest notices for a missing/failing indexer.
- Overlay subscribes `GifterStats` in the same socket and renders a top-3
  leaderboard; the legacy single top-gifter line remains the fallback when
  no stats are indexed yet.
- Tests: `backend/test/gifter-stats.test.ts`, `frontend/test/top-gifters.test.tsx`
  (4 cases), overlay leaderboard case in `overlay-feed.test.tsx`.

### F4. Shareable claim receipts — **IMPLEMENTED**

**What.** Every claimed receipt renders a share card outside the wallet:
link-preview (OG) image from the on-chain SVG plus a `/receipt/[tokenId]`
page. The soulbound NFT already carries the full art — this surfaces it.

**Shipped.**

- `frontend/lib/receipt.ts`: `readReceipt(tokenId)` resolves the NFT through
  the escrow's own `nft()` getter (no new env var), fetches `tokenURI`, and
  `decodeReceiptUri` decodes the base64 JSON + SVG with UTF-8-safe handling.
- `frontend/app/api/receipt/[tokenId]/route.ts`: serves the decoded SVG as
  `image/svg+xml` for link previews; read failures return 404.
- `frontend/app/receipt/[tokenId]/page.tsx`: renders the card with OG
  metadata pointing at that endpoint and an X share intent (site URL from
  `NEXT_PUBLIC_SITE_URL` when configured).
- Tests: `frontend/test/receipt.test.ts` (7 cases) — decoder round-trip,
  UTF-8 card text, malformed payload rejection, OG content type, 404 path,
  Farcaster `fc:frame` embed metadata, and X + Farcaster share intents.
- Farcaster embed/frame shipped on `/receipt/[tokenId]` (`fc:frame` metadata
  in `generateMetadata` plus a `"Share on Farcaster"` Warpcast compose link).

### F5. Overlay gift alerts — **IMPLEMENTED**

**What.** When a new gift lands, the overlay plays a brief alert (sender,
USD basis, card theme, message) for six seconds. Gifting becomes a
live-stream moment — the loop that pulls more gifts.

**Shipped** (`frontend/components/OverlayFeed.tsx`):

- The existing Envio subscription doubles as the alert source: any gift id
  arriving after the first (history-replay) frame enters an alert queue
  and auto-dismisses after `ALERT_TTL_MS` (6 s). History never alerts,
  replayed frames never re-alert, timers are cleaned up on unmount.
- Test in `overlay-feed.test.tsx`: history is silent, a live gift alerts
  once, duplicates do not re-alert, the TTL dismisses. Fake timers cover
  `setTimeout` only, so React's scheduler is untouched.
- Pot contribution alerts are not in this pass: `ContributionEntity` is
  keyed by pot, not handle, so it needs its own subscription filter.

### F6. Meme card themes — **IMPLEMENTED**

**What.** Preset themes on the gift page — "diamond hands", "paper hands",
"to the moon", custom text — rendered by the receipt and echoed in overlay
alerts.

**Shipped.**

- Contract (`contracts/src/StonkGiftNFT.sol`): the receipt card now derives
  its accent color from `keccak256(cardTheme) % 6` — one pure function, six
  palette entries, no on-chain registry, and the same theme always renders
  the same card. The accent drives the top band, theme label and share
  figure; the escape path is untouched.
- Frontend: `frontend/lib/gift.ts` exports `THEMES` (the presets), `CUSTOM_THEME`
  and `themeError`. The widget (`frontend/components/ui/gift-widget/gift-widget.tsx`, previews in
  `frontend/components/brand/theme-art.tsx`) has a "Card theme" picker with the
  presets plus a "Your meme" custom option. The send button stays disabled
  ("Name your theme" / "Theme is too long") until `themeError` passes (a custom
  theme is required and at most 32 UTF-8 bytes). `CreatorGiftWidget` sends the
  chosen theme as `cardTheme`; it does no theme check of its own.
- Tests: `StonkGiftNFT.t.sol` — same theme renders byte-identical cards,
  the accent is the hash-selected palette entry, themes vary across
  colors, unicode themes escape safely. `frontend/test/gift-widget.test.tsx` — the default
  theme is sent as `cardTheme`, an empty custom theme reads "Name your theme", and a
  custom theme over 32 UTF-8 bytes reads "Theme is too long";
  `frontend/test/gift-theme.test.ts` covers `themeError` (empty, byte cap,
  multibyte counted in bytes).
  Contracts: 25 tests across the touched suites; frontend: 95 passing.

### F9. Streamer stock wishlist — **IMPLEMENTED**

**What.** The streamer names the stock they want (`dNVDA`, `SPY.d`, …); the
gift page preselects it. Preferential, never enforced: a gifter may still send any approved stock,
and the USDC swap route (`createGiftWithSwap`) rotates whatever is sent into
the chosen stock, so the streamer always receives tokenized equity.

**Shipped.**

- Contract (`StonkGiftEscrow`): `setStockWishlist(WishlistAuth, signature)`
  — the same EIP-712 voucher pattern as `ClaimAuth`, so the trusted signer
  vouches that the handle's owner chose the token. Anyone may submit;
  unapproved tokens revert `TokenNotApproved`; zero clears; deadline and
  signature reverts match the claim paths. `wishlistOf(handleHash)` view;
  `StockWishlisted(handleHash, token)` event. Nothing in the deposit paths
  reads it, keeping the wishlist advisory by construction.
- Indexer (`backend`): `StockWishlisted` → `StreamerWishlist` entity keyed
  by handle hash, stored verbatim (a zero token is a clear, kept so the web
  layer can tell "cleared" from "never asked" if it ever matters). Handler
  `src/handlers/Wishlists.ts`; event added to `config.template.yaml`.
- Web (`frontend`): `CreatorGiftPage` (a client component) reads `wishlistOf`
  through `readWishlist` in an effect (null when unset or on error) and passes it
  down (`GiftPaySection` → `CreatorGiftWidget` → gift-widget `defaultStock`). The
  widget preselects it when it is one of the offered stocks, else the first stock.
  The old `GiftForm` badge ("this streamer asked for …") and the "any approved
  token still works" hint were not carried over.
- Tests: `Registry.t.sol` — voucher-set, voucher-clear, expired voucher,
  wrong signer, unapproved token, and a deposit of a different token still
  passing (advisory). `backend/test/wishlists.test.ts` — set, replace,
  verbatim clear, per-handle isolation. `frontend/test/gift-widget.test.tsx` covers the
  preselect (a listed wishlist stock is chosen, an unlisted one falls back to
  the first stock). Contracts: 127 passing; frontend: 97
  passing.
- Still open: a signer-side surface for actually choosing the wishlist
  (backend API or CLI that mints the voucher) — the contract accepts any
  properly signed voucher, so this is operator tooling, not protocol
  surface.

---

## P2 — Stretch (only if P0/P1 land early)

### F7. Real tokenized stocks on Base — **IMPLEMENTED**

**Shipped:**

- `contracts/src/libraries/BaseMainnet.sol`: canonical Base mainnet (`8453`)
  addresses for Coinbase `AAPLc` (`0xb200000000000000000000C2e324d24d7eEcd1fb`),
  Chainlink `AAPL/USD` (`0x787f13dEa48Db0897CbCDD985de77809D837F988`) and
  `NVDA/USD`, Circle native `USDC`, Uniswap v3 `SwapRouter02` and `QuoterV2`.
- `contracts/script/DeployMainnet.s.sol`: chain-id-pinned (`8453`) deployment
  script wiring live `AAPLc`, its Chainlink feed, native `USDC` (including
  the EIP-2612 permit probe), Uniswap v3, and `deployments/base-mainnet.json`.
- `contracts/test/fork/MainnetProbe.t.sol`: opt-in Base fork probe
  (`MainnetProbeTest`, extended with `test_probe_escrowWiresLiveAaplcFeedAndUsdc`)
  plus the always-run plain-EVM `MainnetGuardModelControlTest` proving 8-decimal
  non-rebasing custody, total-return `uiMultiplier` receipt scaling, and
  active `policyId` payout gating.
- `MAINNET.md`: Base mainnet (`8453`) address sheet, Tokenized Stocks API
  reference, guard-model verification summary, and fork test command.
- `frontend/lib/registry.ts`: `AAPLc` preset updated to the real Base mainnet
  address (`0xb200000000000000000000C2e324d24d7eEcd1fb`).
- Testnet stand-in: 13 mock B20 stocks on Base Sepolia (`AAPLt` plus twelve
  more, each with its own feed), deployed by `scripts/deploy-stocks.sh`.
  `MockPricedSwapRouter` acts as router and quoter and prices each USDC swap
  from the stock's feed; `scripts/bump-feeds.sh` keeps the feeds inside the
  escrow's price-age window.

### F8. Sponsored claims out of stub — **IMPLEMENTED (offline + client ERC-7677)**

**Shipped:**

- `frontend/app/api/paymaster/route.ts`: the ERC-7677 paymaster proxy the
  CDP docs prescribe — forwards `pm_getPaymasterStubData` /
  `pm_getPaymasterData` plus the bundler methods a smart-account wallet
  needs (`eth_sendUserOperation`, gas estimate, receipt, entry points),
  fails closed on anything else, and answers 503 when
  `CDP_PAYMASTER_URL` is unset. The CDP URL (with its Client API Key)
  stays server-side, and `CDP_PAYMASTER_POLICY_ID` is injected into
  every pm_* context — a caller cannot override it. Upstream JSON-RPC
  responses surface verbatim with `no-store`.
- `frontend/lib/paymaster.ts` + `frontend/app/claim/[giftId]/page.tsx`:
  when `POST /api/claim` reports `sponsored: true`, the claim flow probes
  `wallet_getCapabilities` and routes through EIP-5792 `wallet_sendCalls`
  with `capabilities.paymasterService.url` pointing at `/api/paymaster`,
  falling back cleanly to plain `eth_sendTransaction` with an explicit
  notice when the connected wallet lacks EIP-5792 `paymasterService`.
- The placeholder relay is gone: `POST /api/claim` with `submit: true`
  answers 503 pointing at `/api/paymaster`.
- Tests in `frontend/test/paymaster-proxy.test.ts` (7 cases) and
  `frontend/test/claim-page.test.tsx` (3 cases: EIP-5792 sponsored
  `wallet_sendCalls`, plain-tx fallback on EOA wallets, unconfigured notice).
- Docs: root `.env.example`, `frontend/.env.example`, `frontend/README.md`.

**External credentials needed for live Sepolia smoke:** a CDP key and policy
in the portal (`CDP_PAYMASTER_URL`, `CDP_PAYMASTER_POLICY_ID`) to verify a
live zero-ETH user operation on Base Sepolia.

### F10. Gasless USDC gift (permit + donor) — **IMPLEMENTED**

**Shipped:**

- Contract (`contracts/src/StonkGiftEscrow.sol`, `StonkGiftErrors.sol`):
  - `createGiftWithSwapPermit(p, s, donor, giftDeadline, permitDeadline, permitSig, giftSig)`:
    verifies the donor's EIP-712 `SwapGiftAuth` (including `depositNonce[donor]`
    so vouchers are strictly single-use and tamper-proof), pulls USDC via
    EIP-2612 `permit` (resilient to mempool permit front-running when
    allowance already covers `s.amountIn`), swaps atomically to stock, and
    records the gift with `sender = donor` and `giftId` keyed off `donor`'s nonce.
  - `setPayToken` probes `IERC20Permit.permit` at registration and reverts
    `PayTokenPermitUnsupported` if absent; `MockUSDC` implements `ERC20Permit`.
- Relayer & Web (`frontend/`):
  - `frontend/app/api/gift/route.ts`: `POST /api/gift` validates payloads,
    reads `depositNonce(donor)` from the escrow, verifies `SwapGiftAuth`
    recovery against `donor`, and relays `createGiftWithSwapPermit` from
    `RELAYER_PK` with the Builder Code suffix (answering 503 when unconfigured).
  - `frontend/lib/voucher.ts`, `frontend/lib/escrow.ts`, `frontend/lib/swap.ts`,
    `frontend/lib/chain.ts`: `SWAP_GIFT_TYPES`, `swapGiftVoucherDigest`,
    `readDepositNonce`, `encodeCreateGiftWithSwapPermit`, `readPermitMeta`,
    and `getChainId`.
  - `frontend/lib/gasless-gift.ts`: the gasless USDC route (used by
    `CreatorGiftWidget`) that signs the EIP-2612 `Permit` and `SwapGiftAuth` typed-data payloads
    and posts to `/api/gift`.
- Tests: `contracts/test/SwapGiftPermit.t.sol` (11 cases covering donor
  ownership, donor refund, tampered handle/amount/unlock, wrong signer,
  expired voucher, front-run permit + replay protection, self-serve parity,
  and non-permit pay-token rejection), `frontend/test/gift-relay.test.ts`
  (4 cases), and `frontend/test/gasless-gift.test.ts` (gasless route cases).

---

## Ship order

```
F1 optimistic milestones ──┐
F2 timelock  ──────────────┤── contracts locked by ~Dec 5
                           │
F3 leaderboard ────────────┤
F5 overlay alerts ─────────┼── track surfaces by ~Dec 8
F4 shareable receipts ─────┤
F6 meme themes ────────────┤
F9 stock wishlist ─────────┘
F7 real stocks / F8 sponsorship / F10 gasless gift ── only in leftover time
```

Hard rule: contracts freeze by ~Dec 5 so indexer, web, demo recording and the
write-up (what was built during the quest period, per §6.2 of the rules) get
the last week.

## Submission checklist (from the Official Rules)

- [ ] Video demo posted on X tagging `@buildonbase` (§5.1) — record after the
      Dec 8 freeze, after a full `./scripts/dev-local.sh` dry run.
- [ ] Submission form with the X post link and track: *Meme and Community
      Economies* (§5.2).
- [ ] Form clearly separates pre-existing code from what was built
      Nov 5 – Dec 12 (§6.2) — the commit history backs this up.
- [ ] No claims of rights in the underlying public companies (§6.7) — receipts
      state cost basis and shares only, already true.
- [ ] One submission in this track; a project may win only one track (§5).
