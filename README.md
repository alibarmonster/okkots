# okkots

Infrastructure for gifting tokenized equities to live-stream creators on Base.

A viewer sends a fractional share (`dNVDA`, `dAAPL`, `SPY.d`, `USFR.d`) to a streamer by social
handle. The gift is held in an escrow vault as a programmable card — message, theme, cost basis and
unlock condition — and on claim it releases the shares and mints a collectible receipt. Everything the
audience has gifted aggregates into a live portfolio rendered as a stream overlay.

## Components

| Path | Purpose |
| --- | --- |
| `contracts/` | Escrow vault, memorabilia token, Foundry tests |
| `indexer/` | Event indexer feeding the overlay in real time |
| `web/` | Viewer app, creator dashboard, OBS browser source |

## Surfaces

The web app serves three surfaces plus a dashboard; see `web/README.md` for
routes, scripts, env vars and the exact stubbed-feature notices.

- `/gift/[platform]/[handle]` — a viewer deposits a fractional share for a
  handle, with the cost basis priced from the feed and a staleness badge.
- `/claim/[giftId]` — the creator claims through a signed voucher, gas
  sponsored by the CDP paymaster when configured, else a plain transaction.
- `/overlay/[platform]/[handle]` — a transparent OBS browser source with the
  live portfolio, pending and claimed counted separately.

Without credentials the app stays honest: identity is a labelled dev session,
unsigned claims refuse with a 503, unsponsored claims show the "gas not
sponsored" notice, and a missing indexer surfaces its own notice instead of
zeros.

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

Then open `http://localhost:3005/gift/twitch/<handle>` to gift, `/claim/<giftId>` to claim, and
`/overlay/twitch/<handle>` as an OBS browser source. Gas sponsorship stays off until
`CDP_PAYMASTER_URL` is set (the claim page says so), and the overlay reports a missing indexer instead
of showing zeros.

Verification:

```bash
cd contracts && forge test          # 93 passing, 2 opt-in skips
cd backend  && bun run test         # indexer handlers and schema
cd frontend && bun run test         # money formatting, voucher, overlay
```

## Status

Contracts, indexer and web implemented. Identity is a documented dev session;
Privy OAuth, the ERC-7677 paymaster wiring and production credentials remain.

## Conventions

- Commits: imperative subject, no attribution trailers, no assistant references.
- Every behaviour change ships with a runnable check and a doc update.
- Contracts, indexer and web stay separate packages with explicit interfaces.
