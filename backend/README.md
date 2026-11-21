# StonkGift Indexer

Envio HyperIndex indexer for the `StonkGiftEscrow` contract. Exposes gifts,
pots, streamer portfolios and gifter reputation over GraphQL. Handlers keep
aggregates up to date; nothing is computed at read time.

## Layout

```
config.yaml          chains (Base 8453, Base Sepolia 84532), contract, events
schema.graphql       entity model: ApprovedTokenEntity,
                     GiftEntity, StreamerPortfolio,
                     GifterReputation, PotEntity, ContributionEntity
src/EventHandlers.ts event registrations
src/handlers/        Gifts.ts and Pots.ts aggregates
scripts/verify-totals.ts  chain-vs-indexer verification (see below)
```

## Run locally

Prerequisites: Bun >= 1.4 (`export PATH="$HOME/.bun/bin:$PATH"`), an Envio API
token, Docker for `envio dev`, and Foundry (`~/.foundry/bin`) on PATH for the
verification script.

1. `bun install`
2. `bun run codegen` — regenerate types after any `config.yaml` or
   `schema.graphql` change
3. Copy `.env.example` to `.env` and set `ENVIO_API_TOKEN`
4. `bun run dev` — local pipeline + GraphQL playground at
   http://localhost:8080

The indexer host is a 2 GB VM: never leave `envio dev` or its Postgres
running while compiling (contracts or TypeScript). Stop it with Ctrl-C before
`forge build`.

## Chains and start blocks

`config.yaml` registers `StonkGiftEscrow` on two chains:

| chain         | id    | `start_block`       | address                            |
| ------------- | ----- | -------------------- | ---------------------------------- |
| Base          | 8453  | `0` (placeholder)   | `0x0…0` placeholder                |
| Base Sepolia | 84532 | `0` (placeholder)   | `0x0…0` placeholder                |

Both values carry `TODO` markers in `config.yaml` and must point at a real
deployment (address + deployment block) before the first `envio dev` run;
starting at 0 on a live chain wastes the RPC budget replaying empty history.

## Environment

Copy `.env.example` to `.env`. `envio dev` reads these variables (defaults
verified against the installed envio 3.17.1):

| variable              | default       | purpose                                   |
| --------------------- | ------------- | ----------------------------------------- |
| `ENVIO_API_TOKEN`     | none          | token from https://envio.dev/app/api-tokens |
| `ENVIO_PG_HOST`       | `localhost`   | Postgres host                             |
| `ENVIO_PG_PORT`       | `5433`        | Postgres port                             |
| `ENVIO_PG_USER`       | `postgres`    | Postgres user                             |
| `ENVIO_PG_PASSWORD`   | `testing`     | Postgres password (also honours `ENVIO_POSTGRES_PASSWORD`) |
| `ENVIO_PG_DATABASE`   | `envio-dev`   | database name                             |
| `ENVIO_PG_SSL_MODE`   | `false`       | TLS mode for the Postgres connection      |

The `ENVIO_PG_*` defaults address the Docker-managed Postgres that
`envio dev` starts; override them only when pointing at an external Postgres.

## Commands

```
bun install       install dependencies
bun run codegen   regenerate types from config.yaml and schema.graphql
bun run dev       local pipeline + GraphQL playground (needs Docker)
bun run verify    compare indexer totals with direct chain reads
bun test          handler + schema unit tests
bun run lint      tsc --noEmit over the project
```

## Verification

One command, non-interactive, finishes under 5 minutes:

```
bun run verify
```

`scripts/verify-totals.ts` boots a local anvil (chain id 84532, matching the
`DeployMocks` guard), deploys the mock stack through the Foundry script,
drives a scripted scenario (2 gifts, 1 claim, 1 refund, 1 pot with 3
contributors) with viem, decodes the escrow's own logs, replays them through
the production handlers, and compares every stored field against direct reads
of contract storage. It prints one row per field and exits non-zero on any
mismatch.

No Docker, Postgres or API token is needed: this host has no Docker and
HyperSync never serves a private anvil, so the script replays through the real
handlers against an in-memory envio-shaped store. Swap that store for
`envio dev` + a GraphQL client when Docker exists; the comparison rows stay
valid untouched.
