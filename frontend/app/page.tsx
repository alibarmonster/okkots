// Landing page. Ink hero, paper body, halftone footer. Five bands: the claim, how a gift moves,
// what chat sees, what the contract guarantees, and the way in. See docs/design.md.
// The overlay link only claims "live" when the indexer endpoint is configured;
// unconfigured, it says demo and the overlay itself shows its notice.
import Link from "next/link";

import { CoinCrewHero, type CoinAgent } from "@/components/ui/coin-crew-hero/coin-crew-hero";
import {
  DotBurstFeatureTabs,
  FeatureNote,
  type DotBurstFeature,
} from "@/components/ui/dot-burst-feature-tabs/dot-burst-feature-tabs";
import { DotScreenFooter } from "@/components/ui/dot-screen-footer/dot-screen-footer";
import { GlyphMapCard } from "@/components/ui/glyph-map-card/glyph-map-card";

const GIFT_HREF = "/gift/twitch/alice";
const OVERLAY_HREF = "/overlay/twitch/alice";

/** True when the indexer GraphQL endpoint is wired, so "live" is honest. */
const INDEXER_CONFIGURED = Boolean(process.env.NEXT_PUBLIC_INDEXER_HTTP);

/** USDC pay claims appear only while the pay token env is wired. */
const USDC_PAY_CONFIGURED = Boolean(process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS);

/** Riso ink, warm and two neutrals: the only coin faces the page uses. */
const COINS: CoinAgent[] = [
  { color: "#123f8c", mood: "happy" },
  { color: "#f0458f", mood: "grin" },
  { color: "#efe7d6", mood: "wink" },
  { color: "#1c1917", mood: "cool" },
];

const TICKERS = ["AAPLc", "NVDAc", "TSLAc", "SPYc"];

const STEPS = [
  { n: "01", k: "Pick", body: "A ticker, an amount, one line of text, a card theme." },
  {
    n: "02",
    k: "Lock",
    body: "The shares sit in the escrow contract. Unclaimed, they return to you.",
  },
  {
    n: "03",
    k: "Claim",
    body: "Their social login signs the claim. Shares and a receipt NFT land.",
  },
];

/** Shown between the tabs only while USDC pay is configured; nothing on the
 *  page claims USDC support otherwise. */
const USDC_PAY_FEATURE: DotBurstFeature = {
  id: "usdc",
  title: "Pay in USDC",
  description: "Swap into the stock and gift it, one signature.",
  color: "#c41766",
  card: (
    <FeatureNote
      app="okkots"
      title="Paid 25 USDC"
      body="Swapped into 0.43 AAPLc and locked in escrow in one transaction."
      chip="atomic"
      accent="#c41766"
    >
      <span className="font-mono text-sm tabular-nums">1 prompt · 0.43 shares</span>
    </FeatureNote>
  ),
};

const FEATURES: DotBurstFeature[] = [
  {
    id: "gift",
    title: "Gift a real stock",
    description: "Any approved B20 equity, from a dollar up.",
    color: "#123f8c",
    card: (
      <FeatureNote
        app="okkots"
        title="AAPLc gift"
        body="You sent 0.25 AAPLc to @alice with a note."
        chip="in escrow"
        accent="#123f8c"
      >
        <span className="font-mono text-2xl tabular-nums">$57.84</span>
      </FeatureNote>
    ),
  },
  {
    id: "escrow",
    title: "Locked, refundable",
    description: "Unclaimed gifts return to the sender after expiry.",
    color: "#f0458f",
    card: (
      <FeatureNote
        app="okkots"
        title="Gift expires in 7 days"
        body="If it is never claimed, the shares go back to you."
        chip="refundable"
        accent="#f0458f"
      >
        <span className="font-mono text-sm tabular-nums">unlock · 21 Nov 2026</span>
      </FeatureNote>
    ),
  },
  {
    id: "claim",
    title: "Claim without gas",
    description: "Smart-wallet claim, paymaster sponsored.",
    color: "#0d2f6b",
    card: (
      <FeatureNote
        app="okkots"
        title="@alice claimed 3 gifts"
        body="Signed with a social login, no ETH held at any point."
        chip="claimed"
        accent="#15803d"
      >
        <span className="font-mono text-sm tabular-nums">0.61 shares · 2 receipt NFTs</span>
      </FeatureNote>
    ),
  },
  {
    id: "overlay",
    title: "Live on stream",
    description: "Pending and claimed, counted apart.",
    color: "#1c1917",
    card: (
      <FeatureNote
        app="OBS overlay"
        title="Chat's Portfolio"
        body="A refunded gift never inflates the number chat is proud of."
        chip="live"
        accent="#123f8c"
      >
        <span className="font-mono text-2xl tabular-nums">$1,204.61</span>
      </FeatureNote>
    ),
  },
  ...(USDC_PAY_CONFIGURED ? [USDC_PAY_FEATURE] : []),
];

const GUARANTEES = [
  ["escrow", "Shares sit in the contract, never in a wallet we control."],
  ["clawback", "A gift that is never claimed goes back to its sender, and only to them."],
  ["signed claims", "Every claim carries a signer authorization bound to the handle hash."],
  ["policy", "Payout honours the token's own transfer policy, so compliance is enforced on chain."],
];

const PORTFOLIO_ROWS = [
  ["pending", "held in escrow, still the sender's"],
  ["claimed", "shares delivered, receipt minted"],
  ["refunded", "returned after expiry, out of both columns"],
];

export default function Home() {
  return (
    <main className="min-h-dvh bg-paper text-ink">
      <header className="sticky top-0 z-50 border-b border-ink/15 bg-paper">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-6">
          <Link href="/" className="font-display text-[22px] tracking-[-0.01em]">
            okkots<span className="text-warm">.</span>
          </Link>
          <nav
            aria-label="Primary"
            className="hidden items-center gap-7 text-[14px] text-muted-foreground md:flex"
          >
            <a href="#how" className="hover:text-ink">
              How it works
            </a>
            <a href="#portfolio" className="hover:text-ink">
              Portfolio
            </a>
            <Link href="/dashboard" className="hover:text-ink">
              Dashboard
            </Link>
            <a href="#guarantees" className="hover:text-ink">
              Guarantees
            </a>
          </nav>
          <Link
            href={GIFT_HREF}
            className="ml-auto inline-flex h-10 items-center rounded-full bg-ink px-5 text-[14px] font-medium text-paper transition-[background-color,transform] duration-[160ms] ease-out hover:bg-ink-deep active:scale-[0.97]"
          >
            Send a gift
          </Link>
        </div>
      </header>

      {/* Hero floods the top with the ink plate; the coins sit on paper inside it.
          Both columns hang from one line 96px under the header rule, so the hero
          opens on the same edge every band below it uses. */}
      <section className="bg-ink text-paper">
        <div className="mx-auto grid max-w-[1200px] gap-12 px-6 pt-16 pb-16 md:grid-cols-[1.1fr_1fr] md:items-start md:gap-16 md:pt-24 md:pb-24">
          <div>
            <h1 className="font-display text-[clamp(2.8rem,5.6vw,4.75rem)] leading-[0.96] tracking-[-0.02em] text-paper">
              Gift a stock.
              <br />
              Not a tip.
            </h1>
            <p className="mt-7 max-w-[44ch] text-[17px] leading-[1.65] text-on-ink-muted">
              Send a slice of a tokenized stock to a streamer by handle. It waits in escrow, they
              claim it with a social login, and chat watches it grow on stream.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-x-7 gap-y-4">
              <Link
                href={GIFT_HREF}
                className="inline-flex h-12 items-center rounded-full bg-paper px-7 text-[15px] font-medium text-ink transition-[background-color,transform] duration-[160ms] ease-out hover:bg-paper-2 active:scale-[0.97]"
              >
                Send a gift
              </Link>
              <Link
                href={OVERLAY_HREF}
                className="text-[15px] text-paper underline decoration-warm decoration-2 underline-offset-[6px] hover:decoration-[3px]"
              >
                {INDEXER_CONFIGURED ? "See a live overlay" : "See the overlay (demo data)"}
              </Link>
            </div>
            <ul className="mt-10 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-on-ink-muted">
              {TICKERS.map((t) => (
                <li key={t} className="border border-paper/35 px-2.5 py-1 font-mono text-paper">
                  {t}
                </li>
              ))}
              <li className="ml-1">+ every approved B20 equity</li>
            </ul>
          </div>

          {/* The coins stay a real interactive object; the page owns every word on the hero.
              The component's demo copy and pill stay off the plate. */}
          <CoinCrewHero
            title={<span className="sr-only">Coin crew</span>}
            description={null}
            cta={null}
            agents={COINS}
            speed={0.8}
            className="min-h-[22rem] rounded-none border-0 bg-paper p-0 text-ink md:min-h-[26rem]"
          />
        </div>
      </section>

      {/* How a gift moves */}
      <section id="how" className="border-b border-ink/15">
        <div className="mx-auto max-w-[1200px] px-6 py-16 md:py-24">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h2 className="font-display text-[clamp(1.7rem,2.6vw,2.25rem)] leading-[1.05]">
              Three steps, and the money never leaves the stock.
            </h2>
            <p className="text-[14px] text-muted-foreground">no wallet setup for the creator</p>
          </div>
          {/* The grid runs into the band's gutters so the first slip's text lands on the
              heading's edge; the hairlines between slips carry the inset for the rest. */}
          <ol className="mt-10 -mx-6 grid gap-px bg-ink/20 md:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.n} className="bg-paper px-6 py-6">
                <p className="font-mono text-[12px] tracking-[0.1em] text-muted-foreground">
                  {s.n}
                </p>
                <h3 className="mt-2 font-display text-[22px]">{s.k}</h3>
                <p className="mt-2 max-w-[34ch] text-[15px] leading-[1.6] text-graphite">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* What it does: same container, gutters and 64/96 rhythm as every other band. */}
      <div className="mx-auto max-w-[1200px] px-6 py-16 md:py-24">
        <DotBurstFeatureTabs
          heading={<>Between the tip and the claim.</>}
          items={FEATURES}
          interval={6}
          dotDensity={0.35}
        />
      </div>

      {/* Portfolio */}
      <section
        id="portfolio"
        className="mx-auto grid max-w-[1200px] items-center gap-12 px-6 py-16 md:grid-cols-[1fr_0.95fr] md:py-24"
      >
        <div>
          <h2 className="font-display text-[clamp(1.9rem,3vw,2.6rem)] leading-[1.05]">
            One pool chat can watch.
          </h2>
          <p className="mt-5 max-w-[48ch] text-[16px] leading-[1.65] text-graphite">
            Every gift lands in a public portfolio the stream renders live: pending in one column,
            claimed in the other, so a refund never flatters the total.
          </p>
          <ul className="mt-8 space-y-3 border-t border-ink/20 pt-6">
            {PORTFOLIO_ROWS.map(([k, v]) => (
              <li key={k} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="w-24 font-mono text-[12px] tracking-[0.08em] text-warm-ink">
                  {k}
                </span>
                <span className="text-[15px] text-graphite">{v}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <GlyphMapCard
            label="Live overlay"
            title="@alice · twitch"
            description="Sample data: production renders the live event stream."
            location="Base · escrow"
            ramp="blocks"
            cell={8}
            tone="riso"
            watchers={{
              people: [{ name: "kaito" }, { name: "rani" }, { name: "bejo" }],
              total: 213,
            }}
          />
          <p className="mt-3 text-center text-[12px] text-muted-foreground">
            sample overlay · not live chain data
          </p>
        </div>
      </section>

      {/* Guarantees */}
      <section id="guarantees" className="bg-ink text-paper">
        <div className="mx-auto max-w-[1200px] px-6 py-16 md:py-24">
          <h2 className="font-display text-[clamp(1.7rem,2.6vw,2.25rem)] leading-[1.05] text-paper">
            What the contract guarantees.
          </h2>
          <dl className="mt-10 grid gap-8 md:grid-cols-4">
            {GUARANTEES.map(([k, v]) => (
              <div key={k} className="border-t border-paper/30 pt-4">
                <dt className="font-mono text-[12px] tracking-[0.1em] uppercase text-warm-on-ink">
                  {k}
                </dt>
                <dd className="mt-2 text-[14px] leading-[1.6] text-on-ink-muted">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-12 max-w-[66ch] text-[13px] leading-[1.6] text-on-ink-muted">
            Tokenized stocks are offered to eligible persons outside the US; eligibility is enforced
            by the token&apos;s own transfer policy.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-[1200px] px-6 py-16 text-center md:py-24">
        <h2 className="font-display text-[clamp(2.2rem,4vw,3.2rem)] leading-[1.05]">
          Send the first stock.
        </h2>
        <p className="mx-auto mt-4 max-w-[44ch] text-[16px] leading-[1.65] text-graphite">
          Pick a handle, pick a ticker, write one line. The rest is escrow and a link.
        </p>
        <Link
          href={GIFT_HREF}
          className="mt-8 inline-flex h-12 items-center rounded-full bg-ink px-7 text-[15px] font-medium text-paper transition-[background-color,transform] duration-[160ms] ease-out hover:bg-ink-deep active:scale-[0.97]"
        >
          Send a gift
        </Link>
      </section>

      {/* Halftone footer: displacement only for fine hover pointers, on a backing store
          capped at 1.5x, so the print stays alive without crawling on retina. Grain is
          off: at any strength that survives review it never reaches the eye, and the
          plates carry the print alone. */}
      <DotScreenFooter
        tone="riso"
        plates={2}
        angle={15}
        gap={8}
        radius={56}
        crop={0.18}
        grain={0}
        wordmark="OKKOTS"
        meta={<>© 2026 okkots · built on Base</>}
        columns={[
          {
            title: "Product",
            links: [
              { label: "Gift a stock", href: GIFT_HREF },
              { label: "Claim a gift", href: "/dashboard" },
              { label: "Overlay", href: OVERLAY_HREF },
              { label: "Dashboard", href: "/dashboard" },
            ],
          },
          {
            title: "Build",
            links: [
              { label: "Contracts", href: "https://github.com/alibarmonster/okkots" },
              { label: "Indexer", href: "https://github.com/alibarmonster/okkots" },
              { label: "Repository", href: "https://github.com/alibarmonster/okkots" },
            ],
          },
          {
            title: "Elsewhere",
            links: [
              { label: "X", href: "https://x.com" },
              { label: "Farcaster", href: "https://farcaster.xyz" },
              { label: "Contact", href: "mailto:alibar838@gmail.com" },
            ],
          },
        ]}
      />
    </main>
  );
}
