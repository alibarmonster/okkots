// Landing page. Onda-inspired editorial structure with CoinCrewHero, tokenized stock marquee,
// DotBurstFeatureTabs, multi-platform GlyphMapCard overlays (YouTube, Twitch, Kick) and halftone footer.
// The overlay link only claims "live" when the indexer endpoint is configured;
// unconfigured, it says demo and the overlay itself shows its notice.
import Link from "next/link";

import { getPayTokenAddress } from "@/lib/chain";
import { ProcessSteps, type ProcessStep } from "@/components/landing/process-steps";
import { ScrollWords } from "@/components/landing/scroll-words";
import { SiteHeader } from "@/components/landing/site-header";
import { SplitHeading } from "@/components/landing/split-heading";
import { StartGiftForm } from "@/components/landing/start-gift-form";
import { TickerMarquee } from "@/components/landing/ticker-marquee";
import { CoinCrewHero, type CoinAgent } from "@/components/ui/coin-crew-hero/coin-crew-hero";
import {
  DotBurstFeatureTabs,
  FeatureNote,
  type DotBurstFeature,
} from "@/components/ui/dot-burst-feature-tabs/dot-burst-feature-tabs";
import { DotScreenFooter } from "@/components/ui/dot-screen-footer/dot-screen-footer";
import { GlyphMapCard, type GlyphMapTone } from "@/components/ui/glyph-map-card/glyph-map-card";

const GIFT_HREF = "/alice";
const OVERLAY_HREF = "/overlay/okkots/alice";

/** True when the indexer GraphQL endpoint is wired, so "live" is honest. */
const INDEXER_CONFIGURED = Boolean(process.env.NEXT_PUBLIC_INDEXER_HTTP);

/** USDC pay claims appear only while the pay token env or deployment sheet is wired. */
const USDC_PAY_CONFIGURED = Boolean(getPayTokenAddress());

const CONTAINER = "mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-12";
const SECTION = "border-t border-line py-24 md:py-36";
const H2 = "text-[clamp(2.25rem,4.6vw,4.25rem)] font-medium leading-[0.98] tracking-[-0.04em] text-balance";
const SIDE_P = "text-[17px] leading-relaxed text-ink/70";

const COINS: CoinAgent[] = [
  { color: "#0052ff", mood: "happy" },
  { color: "#f0458f", mood: "grin" },
  { color: "#eef1f7", mood: "wink" },
  { color: "#0a0f1f", mood: "cool" },
  { color: "#f5b83d", mood: "surprised" },
  { color: "#8fb0ff", mood: "shy" },
];

const STEPS: ProcessStep[] = [
  {
    n: "01",
    k: "Pick",
    meta: "under a minute",
    body: "A ticker, an amount, one line of text, a card theme.",
  },
  {
    n: "02",
    k: "Lock",
    meta: "until claimed or expired",
    body: "The shares sit in the escrow contract. Unclaimed, they return to you.",
  },
  {
    n: "03",
    k: "Claim",
    meta: "one social login",
    body: "Their social login signs the claim. Shares and a receipt NFT land.",
  },
];

/** Shown between the tabs only while USDC pay is configured; nothing on the
 *  page claims USDC support otherwise. */
const USDC_PAY_FEATURE: DotBurstFeature = {
  id: "usdc",
  title: "Pay in USDC",
  description: "Swap into the stock and gift it, one signature.",
  color: "#2775ca",
  card: (
    <FeatureNote
      app="okkots"
      title="Paid 25 USDC"
      body="Swapped into 0.43 AAPLc and locked in escrow in one transaction."
      chip="atomic"
      accent="#2775ca"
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
    color: "#0052ff",
    card: (
      <FeatureNote
        app="okkots"
        title="AAPLc gift"
        body="You sent 0.25 AAPLc to @alice with a note."
        chip="in escrow"
        accent="#0052ff"
      >
        <span className="font-mono text-2xl tabular-nums">$57.84</span>
      </FeatureNote>
    ),
  },
  {
    id: "escrow",
    title: "Locked, refundable",
    description: "Unclaimed gifts return to the sender after expiry.",
    color: "#e23d82",
    card: (
      <FeatureNote
        app="okkots"
        title="Gift expires in 7 days"
        body="If it is never claimed, the shares go back to you."
        chip="refundable"
        accent="#e23d82"
      >
        <span className="font-mono text-sm tabular-nums">unlock · 21 Nov 2026</span>
      </FeatureNote>
    ),
  },
  {
    id: "claim",
    title: "Claim without gas",
    description: "Smart-wallet claim, paymaster sponsored.",
    color: "#0a0f1f",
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
    color: "#003ecb",
    card: (
      <FeatureNote
        app="OBS overlay"
        title="Chat's Portfolio"
        body="A refunded gift never inflates the number chat is proud of."
        chip="live"
        accent="#003ecb"
      >
        <span className="font-mono text-2xl tabular-nums">$1,204.61</span>
      </FeatureNote>
    ),
  },
  ...(USDC_PAY_CONFIGURED ? [USDC_PAY_FEATURE] : []),
];

const GUARANTEES: [string, string][] = [
  ["Escrow", "Shares sit in the contract, never in a wallet we control."],
  ["Clawback", "A gift that is never claimed goes back to its sender, and only to them."],
  ["Signed claims", "Every claim carries a signer authorization bound to the handle hash."],
  [
    "Policy",
    "Payout honours the token's own transfer policy, so compliance is enforced on chain.",
  ],
];

const PORTFOLIO_ROWS: [string, string][] = [
  ["pending", "held in escrow, still the sender's"],
  ["claimed", "shares delivered, receipt minted"],
  ["refunded", "returned after expiry, out of both columns"],
];

const OVERLAY_CARDS: {
  id: string;
  image: string;
  imageAlt: string;
  tone: GlyphMapTone;
  ramp: "blocks" | "classic" | "binary";
  title: string;
  description: string;
  watchers: { people: { name: string }[]; total: number };
  offsetClass?: string;
}[] = [
  {
    id: "youtube",
    image: "/glyph/youtube.svg",
    imageAlt: "YouTube logo drawn in glyphs",
    tone: "youtube",
    ramp: "blocks",
    title: "YouTube",
    description: "The same overlay, added as an OBS browser source on a YouTube Live stream.",
    watchers: {
      people: [{ name: "kaito" }, { name: "rani" }, { name: "bejo" }],
      total: 213,
    },
  },
  {
    id: "twitch",
    image: "/glyph/twitch.svg",
    imageAlt: "Twitch logo drawn in glyphs",
    tone: "twitch",
    ramp: "classic",
    title: "Twitch",
    description: "Gifts sent to a Twitch handle, claimed with a Twitch login.",
    watchers: {
      people: [{ name: "kaito" }, { name: "rani" }, { name: "bejo" }],
      total: 482,
    },
    offsetClass: "md:mt-20",
  },
  {
    id: "kick",
    image: "/glyph/kick.svg",
    imageAlt: "Kick logo drawn in glyphs",
    tone: "kick",
    ramp: "binary",
    title: "Kick",
    description: "The same overlay, added as an OBS browser source on a Kick stream.",
    watchers: {
      people: [{ name: "kaito" }, { name: "rani" }, { name: "bejo" }],
      total: 96,
    },
    offsetClass: "md:mt-10",
  },
];

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="bg-paper text-ink">
        {/* Hero */}
        <CoinCrewHero
          agents={COINS}
          speed={0.8}
          track={{ from: [0.58, 1.14], to: [1.14, 0.06] }}
          narrowTrack={{ from: [-0.08, 0.40], to: [0.76, -0.14] }}
          maxCoin={240}
          className="min-h-[100svh] rounded-none bg-paper p-0 sm:p-0"
        >
          <div className={`${CONTAINER} flex flex-1 flex-col justify-center pt-24 pb-10 md:pt-28 md:pb-14`}>
            <div className="my-auto max-w-[44rem]">
              <SplitHeading
                as="h1"
                lines={["Gift a stock.", "Not a tip."]}
                className="text-[clamp(3.25rem,8.4vw,8rem)] font-medium leading-[0.9] tracking-[-0.04em] text-ink"
              />

              <div
                className="hero-rise mt-8 max-w-md"
                style={{ "--d": "700ms" } as React.CSSProperties}
              >
                <p className="text-[17px] leading-relaxed text-ink/75">
                  Send a slice of a tokenized stock to a streamer by handle. It waits in escrow,
                  they claim it with a social login, and chat watches it grow on stream.
                </p>

                <StartGiftForm variant="compact" className="mt-7" />

                <div className="mt-5">
                  <Link
                    href={OVERLAY_HREF}
                    className="text-[14px] font-medium text-ink underline decoration-azure decoration-2 underline-offset-[6px] transition-colors hover:text-azure-600"
                  >
                    {INDEXER_CONFIGURED ? "See a live overlay" : "See the overlay (demo data)"}
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </CoinCrewHero>

        <TickerMarquee />

        {/* Why */}
        <section id="why" aria-label="Why a stock" className={SECTION}>
          <div className={CONTAINER}>
            <div className="lg:w-9/12">
              <ScrollWords
                lead="A tip is spent before the stream ends. A share of a real company stays, and chat can watch it grow."
                rest="Tokenized equities on Base, sent by handle, held in escrow until the creator claims them."
              />
            </div>
          </div>
        </section>

        {/* How */}
        <section id="how" className={SECTION}>
          <div className={CONTAINER}>
            <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
              <h2 className={`${H2} lg:col-span-7`}>
                Three steps, and the money never leaves the stock.
              </h2>
              <p className={`${SIDE_P} lg:col-span-4 lg:col-start-9`}>
                No wallet setup for the creator. Pick a ticker, lock it in escrow, and they claim it
                with a social login.
              </p>
            </div>
            <div className="mt-16 md:mt-24">
              <ProcessSteps steps={STEPS} />
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className={SECTION}>
          <div className={CONTAINER}>
            <DotBurstFeatureTabs
              heading={<>Between the tip and the claim.</>}
              items={FEATURES}
              interval={6}
              dotDensity={0.35}
            />
          </div>
        </section>

        {/* Overlay */}
        <section id="overlay" className={SECTION}>
          <div className={CONTAINER}>
            <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
              <h2 className={`${H2} lg:col-span-7`}>One overlay. Every stream.</h2>
              <div className="lg:col-span-4 lg:col-start-9">
                <p className={SIDE_P}>
                  Chat&apos;s portfolio renders as a browser source, so it sits in YouTube, Twitch
                  and Kick scenes alike. Pending and claimed are counted apart, so a refund never
                  flatters the total.
                </p>
                <ul className="mt-6 space-y-2.5 border-t border-line pt-6">
                  {PORTFOLIO_ROWS.map(([k, v]) => (
                    <li key={k} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <span className="w-24 font-mono text-[12px] tracking-[0.08em] text-warm-ink">
                        {k}
                      </span>
                      <span className="text-[14px] text-text-secondary">{v}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-16 grid gap-x-8 gap-y-14 md:mt-24 md:grid-cols-3">
              {OVERLAY_CARDS.map((card) => (
                <div key={card.id} className={card.offsetClass}>
                  <GlyphMapCard
                    image={card.image}
                    imageAlt={card.imageAlt}
                    tone={card.tone}
                    ramp={card.ramp}
                    title={card.title}
                    description={card.description}
                    location="Base · escrow"
                    label="Overlay · sample"
                    cell={8}
                    watchers={card.watchers}
                    className="max-w-none"
                  />
                  <p className="mt-3 text-[13px] text-muted-foreground">
                    Browser source · 1920×1080
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-12 flex flex-col items-center gap-2 text-center">
              <p className="text-[12px] text-muted-foreground">
                Sample overlays, not live chain data.
              </p>
              <Link
                href={OVERLAY_HREF}
                className="text-[14px] font-medium text-ink underline decoration-azure decoration-2 underline-offset-[6px] transition-colors hover:text-azure-600"
              >
                {INDEXER_CONFIGURED ? "See a live overlay" : "See the overlay (demo data)"}
              </Link>
            </div>
          </div>
        </section>

        {/* Guarantees */}
        <section id="guarantees" className="bg-ink py-24 text-paper md:py-36">
          <div className={CONTAINER}>
            <h2 className={`${H2} text-paper`}>What the contract guarantees.</h2>
            <dl className="mt-16 grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
              {GUARANTEES.map(([k, v]) => (
                <div key={k} className="border-t border-paper/20 pt-6">
                  <dt className="text-[17px] font-medium text-paper">{k}</dt>
                  <dd className="mt-3 text-[15px] leading-[1.6] text-on-ink-muted">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-14 max-w-[66ch] text-[13px] leading-[1.6] text-on-ink-muted">
              Tokenized stocks are offered to eligible persons outside the US; eligibility is
              enforced by the token&apos;s own transfer policy.
            </p>
          </div>
        </section>

        {/* Start */}
        <section id="start" className={SECTION}>
          <div className={CONTAINER}>
            <div className="grid gap-12 lg:grid-cols-12 lg:items-end">
              <div className="min-w-0 lg:col-span-6">
                <h2 className="text-[clamp(3rem,6.5vw,6rem)] font-medium leading-[0.92] tracking-[-0.04em] text-balance text-ink">
                  Send the first stock.
                </h2>
                <p className="mt-6 max-w-[44ch] text-[17px] leading-[1.65] text-ink/70">
                  Pick a handle, pick a ticker, write one line. The rest is escrow and a link.
                </p>
              </div>
              <div className="min-w-0 lg:col-span-5 lg:col-start-8">
                <StartGiftForm variant="large" />
              </div>
            </div>
          </div>
        </section>
      </main>

      <DotScreenFooter
        tone="ink"
        palette={{ ground: "#0a0f1f", ink: "#e9edf6", warm: "#f0458f" }}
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
    </>
  );
}
