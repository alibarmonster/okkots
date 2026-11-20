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

## Status

Contracts, indexer and web implemented. Identity is a documented dev session;
Privy OAuth, the ERC-7677 paymaster wiring and production credentials remain.

## Conventions

- Commits: imperative subject, no attribution trailers, no assistant references.
- Every behaviour change ships with a runnable check and a doc update.
- Contracts, indexer and web stay separate packages with explicit interfaces.
