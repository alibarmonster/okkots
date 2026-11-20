# StonkGift Indexer

Envio HyperIndex indexer for the `StonkGiftEscrow` contract. Exposes gifts,
pots, streamer portfolios and gifter reputation over GraphQL. Handlers keep
aggregates up to date; nothing is computed at read time.

## Layout

```
config.yaml          chains (Base 8453, Base Sepolia 84532), contract, events
schema.graphql       entity model (stub until Task 24)
src/EventHandlers.ts event registrations
```

The contract addresses in `config.yaml` are placeholders (`0x0…0`) and the
`start_block` values are `0`; both must point at a real deployment before the
first `envio dev` run.

## Commands

```
npm install       install dependencies
npm run codegen   regenerate types from config.yaml and schema.graphql
npm run dev       local pipeline + GraphQL playground (needs Docker)
npm run verify    compare indexer totals with direct chain reads (Task 27)
npm run lint      tsc --noEmit over the project
```

## Environment

Copy `.env.example` to `.env` and set `ENVIO_API_TOKEN`.
