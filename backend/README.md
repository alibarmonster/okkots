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
2. `bun run codegen` — regenerate types after any `config.template.yaml` or
   `schema.graphql` change
3. Copy `.env.example` to `.env` and set `ENVIO_API_TOKEN`
4. `bun run dev` — regenerates `config.yaml` (see below), then runs the local
   pipeline + GraphQL playground at http://localhost:8080
5. `bun run check` — proves the endpoint is up: POSTs one query hitting every
   entity root, prints row counts, exits non-zero when the endpoint is down
   or a root is missing

The indexer host is a 2 GB VM: never leave `envio dev` or its Postgres
running while compiling (contracts or TypeScript). Stop it with Ctrl-C before
`forge build`.

## Generated config.yaml

`config.yaml` is not committed — it is generated either by
`scripts/write-config.ts` (for local `anvil`) or by `bun run sync:deployment`
(`../scripts/sync-deployment.mjs`, which reads `deployments/base-sepolia.json`
or `base-mainnet.json`, writes `config.yaml` and `config.hosted.yaml` for Envio
Cloud with `start_block` populated, and updates `.env` and
`frontend/lib/deployment.json`). `bun run dev` runs `write-config.ts`; it reads:

| variable         | meaning                             | default                        |
| ---------------- | ----------------------------------- | ------------------------------ |
| `CHAIN_ID`       | chain to index                      | `84532` (local anvil Base Sepolia) |
| `RPC_URL`        | ingest RPC, used as the data-source | `http://127.0.0.1:8545`       |
| `ESCROW_ADDRESS` | deployed escrow to index           | zero placeholder (indexes nothing) |
| `START_BLOCK`    | first block to index                | `0`                            |

The generated chain entry pins the RPC with `for: sync` — right for a local
chain, where HyperSync would instead read the real Base Sepolia and never see
anvil's events. A real-chain deployment that wants HyperSync drops the `rpc`
block after generating, or points `RPC_URL` at the endpoint it wants.

The end-to-end path — anvil, deploy, indexer, mint, one gift, the indexer
seeing the gift — is driven by `./scripts/demo-local.sh` at the repo root,
which reuses `scripts/dev-local.sh` for the chain half and fails loudly at
the first stage that does not produce what it should.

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
bun run test      handler + schema unit tests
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
