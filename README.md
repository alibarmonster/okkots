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

## Status

Design phase. The product specification is the source of truth for scope and behaviour.

## Conventions

- Commits: imperative subject, no attribution trailers, no assistant references.
- Every behaviour change ships with a runnable check and a doc update.
- Contracts, indexer and web stay separate packages with explicit interfaces.
