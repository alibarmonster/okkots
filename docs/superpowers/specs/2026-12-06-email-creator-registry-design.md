# Okkots as an on-chain gifting platform: email accounts and an on-chain username registry

Date: 2026-12-06. Status: approved; builder check done, questions resolved.

## Intent

Okkots is an on-chain take on tako.id (see tako.id/<creator>/gift). A creator gets a public gift page at
`okkots.alibar.xyz/<username>`. Viewers send tokenized stocks (AAPLt on Base Sepolia today) with a
message, and the creator shows those gifts live through an OBS browser overlay. The product model is the
same as the sibling project jagomoko (`../jagomoko`): email login, a wallet embedded automatically, and
creator handles owned on-chain.

Today the app assumes creators are X or Twitch accounts verified through Privy. That is not the
product, so it is replaced.

## Goals

1. **One account type, email login.** Privy is limited to `loginMethods: ["email"]`, and an embedded
   wallet is created for every user on login (`createOnLogin: "all-users"`, wallet UI hidden), as in
   jagomoko's `components/session-chain.tsx`. The same account can be a creator, a viewer, or both.
2. **Signing in lands on the dashboard.** "Dashboard" is removed from the landing navbar. A fresh
   sign-in from the landing page goes to `/dashboard`; the existing `lib/routing/sign-in.ts` rule stays.
   A sign-in started on a gift page or claim page stays on that page.
3. **A creator is an account that has registered a username.** The registry lives on-chain, so every
   device and the claim server see the same owner. Only registered usernames have a gift page; an
   unknown username renders "not found", with a link to create it.
4. **Two ways for a viewer to pay.**
   - Signed in: pay with mockUSDC from the account's embedded wallet. Use the existing gasless permit
     route (`/api/gift`, `createGiftWithSwapPermit`, relayer pays gas), so the embedded wallet never
     needs ETH.
   - Not signed in: a QR code (plus a button on mobile) opens the same gift page inside a wallet's
     browser (MetaMask and Coinbase Wallet deep links). The injected wallet signs the same gasless
     permit. This path assumes the viewer's wallet already holds mockUSDC (or AAPLt). There is no
     faucet for external wallets. When the balance is too low, the page says so plainly and suggests
     signing in to get the account's test funds (user decision).
5. **$50 test mockUSDC per account.** The first time an account signs in, the server mints 50 mockUSDC
   to its embedded wallet. `MockUSDC.mint` is permissionless, so the relayer key can do it and no admin
   key is needed. It happens once per Privy user. The dashboard also shows the balance and a
   "Get 50 test USDC" button, which works only if the grant hasn't happened yet (for example because
   the automatic call failed).
6. **Creators claim gifts to their own wallet, without gas.** `/api/claim` signs a voucher only when
   the caller's Privy embedded wallet is the on-chain owner of the gift's username. The voucher's
   recipient is that owner wallet. The relayer then submits `claimGift` itself (the escrow allows
   anyone to submit), so the creator never needs ETH. The same ownership check covers pot claims and
   the stock wishlist (`setStockWishlist`), both of which are signer-authorised per handle.
7. **Dashboard like jagomoko's studio.** It keeps the current StudioShell (overview, incoming gifts,
   overlay, sent & refunds, profile). Identity comes from the registry, and there is an onboarding step
   to pick a username when the account has none. Viewer-only accounts still get a useful view: wallet
   balance, the faucet, and gifts they have sent.

## Non-goals

- No X or Twitch login, and no social identity verification. `privyIdentity`'s social path, the
  `/gift/[platform]/[handle]` route and the `x`/`twitch` platform branches go away.
- No change to the escrow contract (`StonkGiftEscrow`). Gift ids, handle hashes and claim vouchers keep
  working as today.
- No mainnet launch work, no real fiat payments, no soundboard, mediashare or XP features from tako.
- No username transfer or rename (it can come later).

## Anti-goals (would make this a failure even if it works)

- Anyone other than the username's owner can get a claim voucher for its gifts.
- A creator's username exists only in their own browser (the current localStorage registry).
- A viewer needs Sepolia ETH to gift or a creator needs ETH to register or claim.
- The faucet can be drained by repeatedly calling it for the same account.

## Constraints

- Base Sepolia (84532). Escrow `0xa5ED…CC0F`, stock AAPLt `0x132E…970A`, mockUSDC `0xddBE…187a`,
  mock swap router `0xf0fB…1940` (rate 1 USD → 1 AAPLt), trusted signer = deployer `0xd058…935a`.
- Handle hashing stays `handleHash("okkots", username)`. That is what gifts, the indexer
  (`StreamerPortfolio`, `GiftEntity.handleHash`) and the overlay already key on.
- Hosted Envio indexer, Hasura schema (see `frontend/lib/indexer.ts`). A redeploy changes its URL; the
  env vars `NEXT_PUBLIC_INDEXER_HTTP` and `NEXT_PUBLIC_INDEXER_WS` must follow.
- Vercel hosting. `NEXT_PUBLIC_*` values are baked in at build time.
- Only `app/providers.tsx` and `lib/session.ts` import `@privy-io/react-auth` (existing rule).
  Server-side Privy access uses `@privy-io/server-auth`.

## Approaches considered

1. **On-chain registry contract, new and separate from the escrow** (chosen). `OkkotsNames`:
   username → owner wallet, plus profile fields, indexed by Envio. It matches the "on-chain platform"
   framing and jagomoko's on-chain realm ownership, and the escrow stays untouched. It costs a contract
   deploy and an indexer redeploy, which the user said is fine.
2. Server database (Upstash Redis or Neon through the Vercel Marketplace). Fastest, but off-chain and
   centralised, which contradicts the product. Rejected.
3. Privy custom metadata as the registry. It can't enforce unique usernames or look up an owner by
   username. Rejected (it is still used for the faucet's once-per-user flag, below).

## Design

### Contract: `OkkotsNames` (contracts/src)

- Username rules, enforced on-chain: 3–20 chars, `[a-z0-9_]`, lowercase. Reserved words are rejected
  on-chain too: the app's top-level routes `dashboard`, `claim`, `overlay`, `receipt`, `api`, `gift`,
  plus `admin` and `okkots`. `alice` is not reserved: after deploy we register it ourselves as the demo
  creator that the landing page links to.
- One username per owner wallet, one owner per username. No transfer, no rename, and no admin role:
  the contract has no owner (our call; squatting on a testnet is acceptable).
- Registration is gasless for the user. `registerFor(name, owner, displayName, bio, deadline,
  signature)` checks an EIP-712 signature by `owner`, so anyone (our relayer) can submit it. A plain
  `register(name, displayName, bio)` for msg.sender also exists.
- `setProfileFor(name, displayName, bio, deadline, signature)` (owner-signed, relayed) and
  `setProfile` (direct). Profile fields have length caps.
- A nonce per owner for replay protection.
- Events: `NameRegistered(nameHash indexed, name, owner indexed, displayName, bio)`,
  `ProfileUpdated(nameHash indexed, displayName, bio)`.
- Views: `ownerOf(name)`, `nameOf(owner)`, `handleHashOf(name)`, which equals
  `keccak256` as `lib/voucher.ts` `handleHash("okkots", name)` computes it. The contract test proves
  the equality.
- Foundry tests cover name validation, reserved names, duplicates, one name per owner, the signature
  path (wrong signer, expired, replayed) and profile updates.
- Deployed with a Foundry script next to `DeployTestnet.s.sol`. The address is recorded in
  `deployments/base-sepolia.json` and synced into `frontend/lib/deployment.json` and the indexer
  config by the existing `sync:deployment` flow.

### Indexer

- Index `OkkotsNames` as a second contract. Add a `Creator` entity keyed by username: name, owner,
  handleHash, displayName, bio, createdAt. Update it on `ProfileUpdated`.
- Redeploy on Envio Cloud, then point the env vars at the new URL.

### Server

- `/api/register` (POST, Privy access token required): takes the owner-signed registration, checks
  that the signer is the caller's Privy embedded wallet, and relays `registerFor` with `RELAYER_PK`.
  `/api/profile` does the same for profile updates.
- `/api/faucet` (POST, Privy access token required): if the Privy user's custom metadata has no
  `okkotsFaucet` flag, set the flag first, then mint 50 mockUSDC (`50_000_000` raw) to the user's
  embedded wallet with `RELAYER_PK`. If the mint fails, clear the flag. Setting it first stops two
  concurrent calls from both minting. If the flag is already set, return 409. The client calls it
  once after the first sign-in, and the dashboard button calls the same route.
- Abuse limits (our call, testnet): once per Privy user for the faucet, one name per wallet on-chain,
  and every relayer-funded route refuses with 503 when the relayer's ETH balance is below a small
  floor (e.g. 0.005 ETH). No email-domain restriction and no IP rate limit.
- The relayer today is the deployer address (`0xd058…935a`, about 0.49 Sepolia ETH). It pays gas for
  registration, profile, faucet, gasless gifts and claims.
- `/api/claim`: identity comes from the registry instead of social accounts. Read `ownerOf(username)`
  on-chain, and require that it equals the caller's Privy embedded wallet and that the gift's
  handleHash is `handleHash("okkots", username)`. The voucher recipient is the owner wallet. After
  signing, the relayer submits `claimGift` and the route returns the tx hash. The labelled dev mode
  (no Privy configured) stays for local runs. Pot claims (`/claim/pot/[potId]`) and the stock
  wishlist use the same ownership check.
- No migration: the live indexer holds no gifts yet (one `ApprovedTokenSet` event), so the x/twitch
  identities can be dropped outright.
- `/api/gift` (gasless permit relay) is unchanged apart from any fix the new flows reveal.

### Frontend

- `app/providers.tsx`: email-only login, embedded wallets for all users, the existing post-sign-in
  redirect and the stale-session self-heal (PR #7).
- `lib/session.ts`: `Session.user` becomes `{ wallet, username? }`. The wallet comes from the Privy
  embedded wallet, and the username from the registry (indexer `Creator` by owner, or an on-chain
  `nameOf` read as fallback). Drop the social identity.
- Landing navbar: remove "Dashboard". The signed-in state shows the username (or "Account") linking to
  `/dashboard`, plus Sign out.
- `/[username]` gift page:
  - The profile comes from the registry, and "not found" shows for unknown names.
  - The gift form keeps today's widget (stock, amount presets, message, card theme).
  - Pay section, signed in: account balance and pay with mockUSDC (gasless permit, signed by the
    embedded wallet through Privy).
  - Pay section, signed out: a QR plus deep-link buttons for MetaMask and Coinbase Wallet, and the
    existing injected-wallet flow when a wallet is present.
- `/dashboard` (StudioShell):
  - With no username: onboarding card to pick a username, display name and bio. It is signed in the
    embedded wallet and relayed.
  - With a username: today's tabs, keyed to `handleHash("okkots", username)`.
  - Wallet card with mockUSDC and AAPLt balances and the faucet button.
  - Claim buttons use `/api/claim` with the owner wallet.
- `/claim/[giftId]`: works for a signed-in owner and explains when the signed-in account isn't the
  gift's creator.
- Overlay: keep `/overlay/okkots/<username>` and show the copyable URL in the dashboard.
- Remove: `/gift/[platform]/[handle]`, the X/Twitch copy, and the localStorage registry
  (`lib/registry.ts` keeps only the featured stocks and username validation shared with the contract
  rules).

### Testing

- Foundry tests for `OkkotsNames`, and backend tests for the new handlers.
- Frontend unit tests for the session mapping, the faucet and register routes (Privy and chain
  mocked), the claim route's ownership check (owner, non-owner, unregistered), the gift page's
  signed-in and signed-out pay sections, and the dashboard onboarding.
- End-to-end on Base Sepolia, run once after deploy:
  1. Register a username with an email account.
  2. Fund a second account through the faucet.
  3. Gift with mockUSDC.
  4. See it in the overlay and the dashboard.
  5. Claim as the creator.

## Left to the builder

- Exact UI copy and layout within the existing playful identity tokens.
- How the client signs typed data with the Privy embedded wallet (Privy's `useSignTypedData` or the
  wallet's EIP-1193 provider), inside `providers.tsx`/`session.ts` per the import rule.
- QR library choice.
- Whether profile reads go through the indexer or direct contract reads, per surface.
- Migration of existing tests that encode X/Twitch identities.
