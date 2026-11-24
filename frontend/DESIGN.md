# okkots Frontend Design System

## Tokens & Palette

- **Surfaces:** `paper` (`#fafbfd`), `paper-2` / `mist` / `surface-2` (`#f1f3f8`), `--surface` (`#eef1f7`), `line` / `border` (`#e2e5ee`).
- **Ink:** `ink` (`#0a0f1f`), `ink-deep` (`#050812`), `muted-foreground` (`#535b6e`), `text-secondary` (`#3c4456`), `on-ink-muted` (`#a3acc2`).
- **Accent & Status:** Base blue `azure` (`#0052ff`, hover `azure-600` `#0041cc`, tint `azure-50` `#eef3ff`), warm riso `warm` (`#f0458f`), `gain` (`#15803d`), `loss` (`#b91c1c`).
- **Browser Surfaces:** `::selection` in `#0052ff` on `#fff`, `caret-color: #0052ff`, `scrollbar-color: #c3c9d6 transparent`, `:focus-visible` 2px `#0052ff` outline with 2px offset.

## Typography

- **Display & Body:** `Host Grotesk` (`--font-host-grotesk`) mapped to `--font-sans`, `--font-display`, and `--font-geist-serif`. Display headings stay at `font-medium` with tracking no tighter than `-0.04em`.
- **Monospace:** `DM Mono` (`--font-dm-mono`) mapped to `--font-mono` and `--font-geist-mono`. Reserved strictly for data: tickers, amounts, handles, step numbers, and durations.
- **No eyebrow kickers:** Section headings stand on their own without category labels above them.

## Motion Inventory

- **Easing & Curves:** `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`), `--ease-in-out` (`cubic-bezier(0.77, 0, 0.175, 1)`), mobile drawer `[0.32, 0.72, 0, 1]`. No `ease-in`, no `scale(0)`.
- **Hero (Primary Authored Moment):** Interactive `CoinCrewHero` belt with drag, fling, poke, blink, and pointer-tracking eyes; `SplitHeading` masked word rise with shrinking ease-out delays; `hero-rise` / `hero-fade` settling within 700ms.
- **Ticker Marquee:** Continuous `linear` 48s CSS track (`translate3d(-50%, 0, 0)`), paused on hover, brand-colored underline reveal on fine hover pointers.
- **Scroll Words & Process Steps:** `ScrollWords` scrubs opacity `[0.25, 1]` over scroll progress; `ProcessSteps` draws a continuous `scale-x-0 -> scale-x-100` azure rule and fills nodes sequentially (`500ms` per step).
- **Reduced Motion:** All keyframes, scroll scrubs, and step draws fall back cleanly under `prefers-reduced-motion: reduce`.

## Honesty Rules

- `INDEXER_CONFIGURED` (`NEXT_PUBLIC_INDEXER_HTTP`) gates whether overlay links read *"See a live overlay"* or *"See the overlay (demo data)"*. Sample glyph cards always remain labelled as sample overlays.
- `USDC_PAY_CONFIGURED` (`NEXT_PUBLIC_PAY_TOKEN_ADDRESS`) gates whether the *"Pay in USDC"* feature tab is rendered.
- `StartGiftForm` exposes only platforms that can claim today (`Twitch` and `X`), while the overlay showcase highlights `YouTube`, `Twitch`, and `Kick` OBS browser source compatibility.
