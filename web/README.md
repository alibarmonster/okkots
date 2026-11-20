# StonkGift web

Next.js 15 App Router app for the three StonkGift surfaces: the gift page,
the claim flow, and the OBS overlay source. This scaffold proves the app
builds and the test harness runs; real surfaces land with later tasks.

## Scripts

- `npm run dev` — dev server on http://localhost:3000
- `npm run build` — production build. On the 2 GB VM run
  `NODE_OPTIONS=--max-old-space-size=1536 npm run build`
- `npm start` — serve the production build
- `npm test` — vitest, one run
- `npm run lint` — ESLint via `next lint`

## Environment

Copy `.env.example` to `.env` and fill in what you have. Every variable is
optional; the feature that needs it degrades with a visible notice in the UI
instead of silently pretending: no signer disables claims, no paymaster means
gas is not sponsored, no indexer endpoint means the overlay says so.
