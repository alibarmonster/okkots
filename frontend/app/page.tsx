// Landing page in the playful okkots identity: a bento of big rounded colour panels on cream,
// the googly-eyed CoinCrewHero, a tilted yellow ticker band, a scrolling stat-pill stack,
// tilted step cards, DotBurstFeatureTabs, GlyphMapCard overlays (YouTube, Twitch, Kick)
// and the halftone footer.
// The overlay link only claims "live" when the indexer endpoint is configured;
// unconfigured, it says demo and the overlay itself shows its notice.
import Link from "next/link";
import {
  BadgeCheck,
  HandCoins,
  LockKeyhole,
  Scale,
  ShieldCheck,
  Signature,
  Timer,
  TrendingUp,
  Tv,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { Eye, IconBadge, PillStack, Starburst, type Pill, type Tone } from "@/components/brand/brand";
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
/** Outer gutter that turns every section into a rounded panel on the cream board. */
const BOARD = "px-3 sm:px-4";
const PANEL = "overflow-hidden rounded-[36px] md:rounded-[48px]";
const SECTION = "py-20 md:py-28";
const H2 = "display text-[clamp(2.6rem,5.4vw,5rem)] text-balance";
const SIDE_P = "text-[17px] leading-relaxed font-medium text-text-secondary";

const COINS: CoinAgent[] = [
  { color: "#e0115f", mood: "happy" },
  { color: "#ffc917", mood: "surprised" },
  { color: "#e4d9fb", mood: "wink" },
  { color: "#ff5b24", mood: "grin" },
  { color: "#b5e0f2", mood: "shy" },
  { color: "#fff3df", mood: "happy" },
];

/** Sample activity for the pill stack; labelled as samples on the page. */
const PILLS: Pill[] = [
  { tone: "pink", badge: "yellow", icon: HandCoins, value: "0.25 AAPLc", label: "sent to @alice with a note" },
  { tone: "sky", badge: "white", icon: LockKeyhole, value: "$57.84", label: "held in escrow" },
  { tone: "yellow", badge: "white", icon: TrendingUp, value: "+3.18%", label: "NVDAc since the gift" },
  { tone: "white", badge: "lilac", icon: BadgeCheck, value: "3 gifts", label: "claimed by @kaito" },
  { tone: "orange", badge: "white", icon: Timer, value: "7 days", label: "to claim, then it goes back" },
  { tone: "plum", badge: "pink", icon: Tv, value: "$1,204", label: "chat's portfolio on stream" },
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
    color: "#e0115f",
    card: (
      <FeatureNote
        app="okkots"
        title="AAPLc gift"
        body="You sent 0.25 AAPLc to @alice with a note."
        chip="in escrow"
        accent="#e0115f"
      >
        <span className="font-mono text-2xl tabular-nums">$57.84</span>
      </FeatureNote>
    ),
  },
  {
    id: "escrow",
    title: "Locked, refundable",
    description: "Unclaimed gifts return to the sender after expiry.",
    color: "#ff5b24",
    card: (
      <FeatureNote
        app="okkots"
        title="Gift expires in 7 days"
        body="If it is never claimed, the shares go back to you."
        chip="refundable"
        accent="#c2410c"
      >
        <span className="font-mono text-sm tabular-nums">unlock · 21 Nov 2026</span>
      </FeatureNote>
    ),
  },
  {
    id: "claim",
    title: "Claim without gas",
    description: "Smart-wallet claim, paymaster sponsored.",
    color: "#26172e",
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
    color: "#5b34e6",
    card: (
      <FeatureNote
        app="OBS overlay"
        title="Chat's Portfolio"
        body="A refunded gift never inflates the number chat is proud of."
        chip="live"
        accent="#5b34e6"
      >
        <span className="font-mono text-2xl tabular-nums">$1,204.61</span>
      </FeatureNote>
    ),
  },
  ...(USDC_PAY_CONFIGURED ? [USDC_PAY_FEATURE] : []),
];

const GUARANTEES: { k: string; v: string; icon: LucideIcon; tone: Tone }[] = [
  { k: "Escrow", v: "Shares sit in the contract, never in a wallet we control.", icon: ShieldCheck, tone: "yellow" },
  { k: "Clawback", v: "A gift that is never claimed goes back to its sender, and only to them.", icon: Undo2, tone: "lilac" },
  { k: "Signed claims", v: "Every claim carries a signer authorization bound to the handle hash.", icon: Signature, tone: "sky" },
  {
    k: "Policy",
    v: "Payout honours the token's own transfer policy, so compliance is enforced on chain.",
    icon: Scale,
    tone: "orange",
  },
];

const PORTFOLIO_ROWS: [string, string, Tone][] = [
  ["pending", "held in escrow, still the sender's", "yellow"],
  ["claimed", "shares delivered, receipt minted", "pink"],
  ["refunded", "returned after expiry, out of both columns", "white"],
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
    tone: "pop-pink",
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
    tone: "pop-violet",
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
    tone: "pop-plum",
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
      <main id="main" className="flex flex-col gap-3 bg-paper pt-3 text-ink sm:gap-4 sm:pt-4">
        {/* Hero */}
        <div className={`${BOARD} sr-hero-out`}>
          <CoinCrewHero
            agents={COINS}
            speed={0.8}
            track={{ from: [0.58, 1.14], to: [1.14, 0.06] }}
            narrowTrack={{ from: [-0.18, 1.04], to: [1.18, 0.8] }}
            maxCoin={240}
            className={`min-h-[calc(100svh-1.5rem)] bg-ink p-0 text-paper sm:p-0 ${PANEL}`}
          >
            <div className={`${CONTAINER} flex flex-1 flex-col justify-center pt-28 pb-60 md:pt-32 md:pb-16`}>
              <div className="sr-hero-copy relative my-auto max-w-[46rem]">
                <Starburst
                  tone="yellow"
                  size={128}
                  className="pop-in absolute -top-20 right-0 hidden rotate-12 sm:grid lg:-right-24"
                >
                  Zero gas to claim
                </Starburst>
                <SplitHeading
                  as="h1"
                  lines={["Gift a stock.", "Not a tip."]}
                  lineClassNames={["", "text-yellow"]}
                  className="display text-[clamp(3.6rem,9.6vw,9rem)] leading-[0.88] tracking-[-0.05em] text-paper"
                />

                <div
                  className="hero-rise mt-8 max-w-lg"
                  style={{ "--d": "700ms" } as React.CSSProperties}
                >
                  <p className="text-[18px] leading-relaxed font-medium text-paper/85">
                    Send a slice of a tokenized stock to a streamer by handle. It waits in escrow,
                    they claim it with a social login, and chat watches it grow on stream.
                  </p>

                  <StartGiftForm variant="compact" on="dark" className="mt-7" />

                  <div className="mt-6">
                    <Link
                      href={OVERLAY_HREF}
                      className="inline-flex items-center gap-2 text-[15px] font-bold text-paper underline decoration-yellow decoration-[3px] underline-offset-[7px] transition-colors hover:text-yellow"
                    >
                      {INDEXER_CONFIGURED ? "See a live overlay" : "See the overlay (demo data)"}
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </CoinCrewHero>
        </div>

        <TickerMarquee />

        {/* Why */}
        <section id="why" aria-label="Why a stock" className={BOARD}>
          <div className={`${PANEL} sr-panel bg-card`}>
            <div className={`${CONTAINER} grid items-center gap-12 py-16 md:py-24 lg:grid-cols-12`}>
              <div className="sr-left lg:col-span-7">
                <ScrollWords
                  lead="A tip is spent before the stream ends. A share of a real company stays, and chat can watch it grow."
                  rest="Tokenized equities on Base, sent by handle, held in escrow until the creator claims them."
                />
              </div>
              <div className="sr-right relative lg:col-span-5">
                <div className="rounded-[40px] bg-lilac p-4 sm:p-5">
                  <div className="mb-3 flex items-center justify-between px-2 pt-1">
                    <span className="flex gap-1.5 text-[34px]">
                      <Eye size="0.9em" outlined blinkDelay={120} />
                      <Eye size="0.9em" outlined blinkDelay={180} />
                    </span>
                    <span className="rounded-full bg-white px-3 py-1.5 font-mono text-[11px] font-medium tracking-[0.04em] text-ink uppercase">
                      Sample activity
                    </span>
                  </div>
                  <PillStack pills={PILLS} className="h-[26rem]" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How */}
        <section id="how" className={`${BOARD}`}>
          <div className={`${CONTAINER} ${SECTION}`}>
            <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
              <h2 className={`${H2} sr-left lg:col-span-8`}>
                Three steps, and the money never leaves the <span className="text-pink">stock.</span>
              </h2>
              <p className={`${SIDE_P} sr-rise lg:col-span-4`}>
                No wallet setup for the creator. Pick a ticker, lock it in escrow, and they claim it
                with a social login.
              </p>
            </div>
            <div className="mt-14 md:mt-20">
              <ProcessSteps steps={STEPS} />
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className={BOARD}>
          <div className={`${PANEL} sr-panel bg-paper-2`}>
            <div className={`${CONTAINER} ${SECTION}`}>
              <DotBurstFeatureTabs
                heading={<>Between the tip and the claim.</>}
                items={FEATURES}
                interval={6}
                dotDensity={0.35}
              />
            </div>
          </div>
        </section>

        {/* Overlay */}
        <section id="overlay" className={BOARD}>
          <div className={`${PANEL} sr-panel bg-lilac`}>
            <div className={`${CONTAINER} ${SECTION}`}>
              <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
                <h2 className={`${H2} sr-left lg:col-span-7`}>One overlay. Every stream.</h2>
                <div className="sr-rise lg:col-span-5">
                  <p className={SIDE_P}>
                    Chat&apos;s portfolio renders as a browser source, so it sits in YouTube, Twitch
                    and Kick scenes alike. Pending and claimed are counted apart, so a refund never
                    flatters the total.
                  </p>
                  <ul className="mt-6 flex flex-col gap-2">
                    {PORTFOLIO_ROWS.map(([k, v, tone]) => (
                      <li key={k} className="flex flex-wrap items-center gap-3">
                        <span
                          className={`w-24 rounded-full px-3 py-1.5 text-center font-mono text-[12px] font-medium ${
                            tone === "pink" ? "bg-pink text-white" : tone === "yellow" ? "bg-yellow text-ink" : "bg-white text-ink"
                          }`}
                        >
                          {k}
                        </span>
                        <span className="text-[14px] font-medium text-text-secondary">{v}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="mt-14 grid gap-x-6 gap-y-12 md:mt-20 md:grid-cols-3">
                {OVERLAY_CARDS.map((card, i) => (
                  <div
                    key={card.id}
                    className={`sr-parallax ${card.offsetClass}`}
                    style={{ "--sr-from": `${[50, 120, 80][i]}px`, "--sr-to": `${[-50, -120, -80][i]}px` } as React.CSSProperties}
                  >
                    <div className={i === 0 ? "md:-rotate-2" : i === 1 ? "md:rotate-1" : "md:-rotate-1"}>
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
                    </div>
                    <p className="mt-4 text-[13px] font-semibold text-text-secondary">
                      Browser source · 1920×1080
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-12 flex flex-col items-center gap-3 text-center">
                <p className="text-[13px] font-medium text-text-secondary">
                  Sample overlays, not live chain data.
                </p>
                <Link
                  href={OVERLAY_HREF}
                  className="inline-flex h-12 items-center rounded-full bg-ink px-6 text-[15px] font-bold text-paper transition-colors hover:bg-pink"
                >
                  {INDEXER_CONFIGURED ? "See a live overlay" : "See the overlay (demo data)"}
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Guarantees */}
        <section id="guarantees" className={BOARD}>
          <div className={`${PANEL} sr-panel bg-pink text-white`}>
            <div className={`${CONTAINER} ${SECTION}`}>
              <h2 className={`${H2} sr-left max-w-4xl text-white`}>What the contract guarantees.</h2>
              <dl className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {GUARANTEES.map(({ k, v, icon, tone }, i) => (
                  <div
                    key={k}
                    style={{ "--sr-delay": `${i * 7}%` } as React.CSSProperties}
                    className={`sr-pop flex flex-col rounded-[32px] bg-white p-6 text-ink ${i % 2 ? "lg:mt-8" : ""}`}
                  >
                    <IconBadge icon={icon} tone={tone} size={56} />
                    <dt className="display mt-10 text-[28px] leading-none">{k}</dt>
                    <dd className="mt-3 text-[15px] leading-[1.55] font-medium text-text-secondary">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-12 max-w-[66ch] text-[13px] leading-[1.6] font-medium text-white">
                Tokenized stocks are offered to eligible persons outside the US; eligibility is
                enforced by the token&apos;s own transfer policy.
              </p>
            </div>
          </div>
        </section>

        {/* Start */}
        <section id="start" className={`${BOARD} pb-3 sm:pb-4`}>
          <div className={`${PANEL} sr-panel relative bg-yellow`}>
            <div className={`${CONTAINER} ${SECTION} grid gap-12 lg:grid-cols-12 lg:items-center`}>
              <div className="min-w-0 lg:col-span-6">
                <h2 className="display text-[clamp(3.2rem,7.4vw,7rem)] leading-[0.88] tracking-[-0.05em] text-balance text-ink">
                  <span className="sr-only">Send the first stock.</span>
                  <span aria-hidden="true">
                    Send the first st
                    <span className="sr-zoom inline-block">
                      <Eye size="0.62em" outlined blinkDelay={400} className="mx-[0.02em] translate-y-[0.04em]" />
                    </span>
                    ck.
                  </span>
                </h2>
                <p className="mt-6 max-w-[44ch] text-[18px] leading-[1.6] font-semibold text-ink/80">
                  Pick a handle, pick a ticker, write one line. The rest is escrow and a link.
                </p>
              </div>
              <div className="sr-rise min-w-0 lg:col-span-5 lg:col-start-8">
                <StartGiftForm variant="large" />
              </div>
            </div>
          </div>
        </section>
      </main>

      <DotScreenFooter
        tone="ink"
        palette={{ ground: "#26172e", ink: "#fff3df", warm: "#e0115f" }}
        fontFamily="var(--font-display), ui-sans-serif, system-ui, sans-serif"
        plates={2}
        angle={15}
        gap={8}
        radius={56}
        crop={0.18}
        grain={0}
        wordmark="okkots"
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
