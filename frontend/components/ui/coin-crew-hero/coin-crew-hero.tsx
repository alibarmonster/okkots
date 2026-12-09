"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { createRandom } from "@/lib/random";
import { CoinFace, COIN_MOODS as MOODS, COIN_PALETTE as PALETTE, faceInk, shade, type CoinMood } from "@/components/brand/coin-face";

export type { CoinMood };


export interface CoinAgent {
  /** Flat face color; the rim is a darker shade of it. */
  color: string;
  /** The face it starts with. */
  mood: CoinMood;
}

export interface CoinTrack {
  from: [number, number];
  to: [number, number];
}

export interface CoinCrewHeroProps extends Omit<ComponentProps<"section">, "title"> {
  /** Headline, top left. @default "Meet your new team" */
  title?: ReactNode;
  /** Two-line description under the headline. Pass `null` to omit it when the host page carries the copy. */
  description?: ReactNode;
  /** The pill call to action. Pass `href` for a link or `onClick` for a button; pass `null` to omit the pill when the host page supplies its own CTA. @default { label: "Hire the crew", href: "#" } */
  cta?: { label: string; href?: string; onClick?: () => void } | null;
  /** Optional custom hero foreground rendered instead of the default title/description/cta block. */
  children?: ReactNode;
  /** The coins in the parade, in order. @default a seeded crew drawn from `palette` */
  agents?: CoinAgent[];
  /** Colors for the default crew. @default eight bright flats */
  palette?: string[];
  /** Conveyor speed multiplier. @default 1 */
  speed?: number;
  /** Seed for the default crew, blinks and new moods. @default "crew" */
  seed?: string | number;
  /** Diagonal belt endpoints as fractions of card width and height. */
  track?: CoinTrack;
  /** Diagonal belt endpoints used when card width is below `narrowBelow`. */
  narrowTrack?: CoinTrack;
  /** Width threshold in px below which `narrowTrack` applies. @default 768 */
  narrowBelow?: number;
  /** Maximum base coin diameter in px. @default 200 */
  maxCoin?: number;
  /** Called when a coin is poked (clicked, tapped or via the "Poke a coin" button). */
  onPoke?: (agent: CoinAgent, index: number) => void;
}

/** Coins on the belt at once. */
const SLOTS = 8;
/** Stacked layers that make the rim. */
const RIM = 8;

type Mode = "line" | "held" | "flung" | "return";

interface CoinState {
  agent: number;
  mode: Mode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  since: number;
  flip: number;
  flipMood: CoinMood | null;
  wobble: number;
  wobbleV: number;
  blinkAt: number;
  /** When the current fling or return started, in seconds. */
  t0: number;
  from: { x: number; y: number; angle: number };
}

/**
 * A hero card for a fictional agent product with a diagonal parade of chunky coin characters rolling
 * up and out of the card. Coins near the bottom are larger; toward the top they shrink and tilt to
 * show more rim. The line moves like a conveyor, each coin bobbing as it rolls; they blink and their
 * eyes follow the pointer. Hover squishes a coin, a poke flips it over to a new mood and bumps its
 * neighbors, and a coin can be dragged out of the line and flung: it tumbles off the card's edges and
 * rejoins the line at its gap.
 *
 * The parade is decorative (aria-hidden); the headline, description and CTA are the content, and a
 * visually hidden "Poke a coin" button lets keyboard users poke one too. One rAF loop writes every
 * transform. Reduced motion: a still diagonal, and a poke only swaps the face.
 */
export function CoinCrewHero({
  title = "Meet your new team",
  description = (
    <>
      Eight small agents that file, follow up and tidy up.
      <br />
      They never sleep, but they do blink.
    </>
  ),
  cta = { label: "Hire the crew", href: "#" },
  children,
  agents,
  palette = PALETTE,
  speed = 1,
  seed = "crew",
  track,
  narrowTrack,
  narrowBelow = 768,
  maxCoin = 200,
  onPoke,
  className,
  ...props
}: CoinCrewHeroProps) {
  const reduceMotion = useReducedMotion();
  const crew: CoinAgent[] =
    agents ??
    (() => {
      const r = createRandom(`${seed}:crew`);
      return Array.from({ length: 12 }, (_, i) => ({ color: palette[i % palette.length], mood: r.pick(MOODS) }));
    })();
  const crewKey = JSON.stringify(crew);
  // Which agent sits in each slot, and the face each slot shows right now.
  const [slots, setSlots] = useState(() => Array.from({ length: SLOTS }, (_, i) => ({ agent: i % crew.length, mood: crew[i % crew.length].mood })));
  const cardRef = useRef<HTMLElement>(null);
  const coinRefs = useRef<(HTMLDivElement | null)[]>([]);
  const engine = useRef<{ poke: (slot: number) => void } | null>(null);
  const live = useRef({ speed, onPoke, crew, reduceMotion, slots, track, narrowTrack, narrowBelow, maxCoin });
  useEffect(() => {
    live.current = { speed, onPoke, crew, reduceMotion, slots, track, narrowTrack, narrowBelow, maxCoin };
  });

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const rng = createRandom(`${seed}:life`);
    let width = 1;
    let height = 1;
    let base = 100;
    let belt = 0;
    let raf = 0;
    let last = 0;
    let clock = 0;
    let inView = true;
    const pointer = { x: -1e4, y: -1e4, inside: false };
    const state: CoinState[] = Array.from({ length: SLOTS }, (_, i) => ({
      agent: i % live.current.crew.length,
      mode: "line" as Mode,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      angle: 0,
      spin: 0,
      since: 0,
      flip: -1,
      flipMood: null,
      wobble: 0,
      wobbleV: 0,
      blinkAt: rng.range(1, 6),
      t0: 0,
      from: { x: 0, y: 0, angle: 0 },
    }));
    let drag: { slot: number; dx: number; dy: number; lastX: number; lastY: number; lastT: number; vx: number; vy: number; moved: boolean; startX: number; startY: number } | null = null;

    /** Where slot i sits on the belt: position along the diagonal, size and tilt. */
    const place = (i: number) => {
      const { track: wide, narrowTrack: narrow, narrowBelow: bp } = live.current;
      const active = width < bp && narrow ? narrow : wide ?? { from: [0.36, 1.14], to: [1.16, -0.2] };
      const [fx, fy] = active.from;
      const [tx, ty] = active.to;
      const s = (((i + belt) / SLOTS) % 1 + 1) % 1;
      const x = width * (fx + s * (tx - fx));
      const y = height * (fy + s * (ty - fy));
      const size = base * (1.15 - s * 0.62);
      return { s, x, y, size };
    };

    const measure = () => {
      width = card.clientWidth;
      height = card.clientHeight;
      base = Math.max(64, Math.min(live.current.maxCoin, Math.min(width * 0.235, height * 0.42)));
      card.style.setProperty("--coin", `${base}px`);
    };

    const setMood = (slot: number, mood: CoinMood) => setSlots((list) => list.map((s, i) => (i === slot ? { ...s, mood } : s)));

    const poke = (slot: number) => {
      const c = state[slot];
      const current = live.current.slots[slot]?.mood ?? "happy";
      const next = MOODS[(MOODS.indexOf(current) + 1 + rng.int(0, MOODS.length - 2)) % MOODS.length];
      const { crew: list, onPoke: cb, reduceMotion: still } = live.current;
      cb?.(list[c.agent % list.length], slot);
      if (still) {
        setMood(slot, next);
        return;
      }
      c.flip = 0;
      c.flipMood = next;
      // Neighbors on the belt get a nudge.
      for (const n of [slot - 1, slot + 1]) {
        const o = state[(n + SLOTS) % SLOTS];
        if (o) o.wobbleV += n < slot ? -6 : 6;
      }
      wake();
    };
    engine.current = { poke };

    const frame = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      const still = live.current.reduceMotion;
      if (!still) {
        clock += dt;
        belt += dt * 0.085 * live.current.speed;
      }
      const order: { i: number; s: number }[] = [];
      for (let i = 0; i < SLOTS; i++) {
        const el = coinRefs.current[i];
        const c = state[i];
        if (!el) continue;
        const p = place(i);
        // A coin that left the top re-enters at the bottom as the next agent in the crew.
        if (!still && c.mode === "line" && p.s < 0.02 && c.since > 1) {
          const list = live.current.crew;
          c.agent = (c.agent + SLOTS) % list.length;
          setSlots((cur) => cur.map((s, k) => (k === i ? { agent: c.agent, mood: list[c.agent].mood } : s)));
          c.since = 0;
        }
        c.since += dt;
        const bob = still ? 0 : Math.sin(clock * 3.1 + i * 1.7) * base * 0.025;
        const roll = still ? 0 : Math.sin(clock * 1.6 + i) * 6;
        // Neighbor wobble: a damped spring on a small angle.
        c.wobbleV += (-c.wobble * 90 - c.wobbleV * 9) * dt;
        c.wobble += c.wobbleV * dt;

        let x = p.x;
        let y = p.y + bob;
        let angle = roll + c.wobble;
        if (c.mode === "held") {
          x = c.x;
          y = c.y;
          angle = c.angle;
        } else if (c.mode === "flung") {
          c.vy += 2600 * dt;
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.angle += c.spin * dt;
          const r = p.size * 0.5;
          // Bounce off the card's edges, losing a little energy each time.
          if (c.x < r) {
            c.x = r;
            c.vx = Math.abs(c.vx) * 0.55;
            c.spin *= -0.7;
          }
          if (c.x > width - r) {
            c.x = width - r;
            c.vx = -Math.abs(c.vx) * 0.55;
            c.spin *= -0.7;
          }
          if (c.y < r) {
            c.y = r;
            c.vy = Math.abs(c.vy) * 0.5;
          }
          if (c.y > height - r) {
            c.y = height - r;
            c.vy = -Math.abs(c.vy) * 0.5;
            c.vx *= 0.8;
            c.spin *= 0.8;
          }
          if (now / 1000 - c.t0 > 1.5) {
            c.mode = "return";
            c.from = { x: c.x, y: c.y, angle: c.angle };
            c.t0 = now / 1000;
          }
          x = c.x;
          y = c.y;
          angle = c.angle;
        } else if (c.mode === "return") {
          const t = Math.min(1, (now / 1000 - c.t0) / 0.55);
          const e = 1 - (1 - t) ** 3;
          x = c.from.x + (x - c.from.x) * e;
          y = c.from.y + (y - c.from.y) * e;
          angle = c.from.angle * (1 - e) + angle * e;
          if (t >= 1) c.mode = "line";
        }

        // Flip through edge-on; the new face appears at the halfway point.
        let flipScale = 1;
        if (c.flip >= 0) {
          c.flip += dt / 0.55;
          if (c.flip >= 0.5 && c.flipMood) {
            setMood(i, c.flipMood);
            c.flipMood = null;
          }
          flipScale = Math.cos(Math.min(1, c.flip) * Math.PI * 2);
          if (c.flip >= 1) c.flip = -1;
        }

        // Hover squish, and eyes that look at the pointer.
        const dx = pointer.x - x;
        const dy = pointer.y - y;
        const dist = Math.hypot(dx, dy);
        const hovered = pointer.inside && dist < p.size * 0.5 && c.mode === "line";
        const sq = hovered && !still ? 0.06 : 0;
        const look = pointer.inside && !still ? Math.min(1, dist / (p.size * 0.6)) : 0;
        const eyes = el.querySelector<SVGGElement>("[data-eyes]");
        // Blink now and then.
        let blink = 1;
        if (!still) {
          if (clock > c.blinkAt) {
            if (clock > c.blinkAt + 0.14) c.blinkAt = clock + rng.range(1.8, 6);
            else blink = 0.12;
          }
        }
        if (eyes) eyes.setAttribute("transform", `translate(${dist ? ((dx / dist) * 5 * look).toFixed(2) : 0} ${dist ? ((dy / dist) * 4 * look).toFixed(2) : 0}) scale(1 ${blink})`);

        const tilt = p.s;
        const scale = p.size / base;
        const rim = base * 0.075 * (1 + tilt * 0.9);
        el.style.setProperty("--rx", `${((rim / RIM) * 0.55).toFixed(2)}px`);
        el.style.setProperty("--ry", `${((rim / RIM) * 0.85).toFixed(2)}px`);
        el.style.transform = `translate3d(${(x - base / 2).toFixed(1)}px, ${(y - base / 2).toFixed(1)}px, 0) rotate(${angle.toFixed(2)}deg) scale(${(scale * (1 + sq) * Math.max(0.04, Math.abs(flipScale))).toFixed(3)}, ${(scale * (1 - sq) * (1 - tilt * 0.09)).toFixed(3)})`;
        el.style.opacity = "1";
        order.push({ i, s: c.mode === "line" ? p.s : -1 });
      }
      // Bigger (lower) coins in front; a lifted or tumbling coin above them all.
      order.sort((a, b) => b.s - a.s).forEach((o, k) => {
        const el = coinRefs.current[o.i];
        if (el) el.style.zIndex = String(k + 1);
      });
      if (inView && !document.hidden && !still) raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      if (!raf) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };

    const local = (e: PointerEvent) => {
      const b = card.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.inside = true;
      if (drag) {
        const c = state[drag.slot];
        if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6) {
          drag.moved = true;
          c.mode = "held";
          c.angle = 0;
        }
        if (drag.moved) {
          const t = performance.now();
          const dtm = Math.max(1, t - drag.lastT) / 1000;
          drag.vx = (p.x - drag.lastX) / dtm;
          drag.vy = (p.y - drag.lastY) / dtm;
          drag.lastX = p.x;
          drag.lastY = p.y;
          drag.lastT = t;
          c.x = p.x - drag.dx;
          c.y = p.y - drag.dy;
          c.angle += drag.vx * 0.004;
        }
      }
      if (live.current.reduceMotion) return;
      wake();
    };
    const onLeave = () => {
      pointer.inside = false;
    };
    const onUp = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      const c = state[d.slot];
      if (!d.moved) {
        poke(d.slot);
        return;
      }
      c.mode = "flung";
      c.vx = Math.max(-2600, Math.min(2600, d.vx));
      c.vy = Math.max(-2600, Math.min(2600, d.vy));
      c.spin = c.vx * 0.5;
      c.t0 = performance.now() / 1000;
      wake();
    };
    const onDown = (e: PointerEvent) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>("[data-coin]");
      if (!target) return;
      const slot = Number(target.dataset.coin);
      const c = state[slot];
      if (c.mode !== "line") return;
      const p = local(e);
      const at = place(slot);
      if (live.current.reduceMotion) {
        poke(slot);
        return;
      }
      e.preventDefault();
      drag = { slot, dx: p.x - at.x, dy: p.y - at.y, lastX: p.x, lastY: p.y, lastT: performance.now(), vx: 0, vy: 0, moved: false, startX: e.clientX, startY: e.clientY };
      c.x = at.x;
      c.y = at.y;
    };

    measure();
    const ro = new ResizeObserver(() => {
      measure();
      wake();
    });
    ro.observe(card);
    const io = new IntersectionObserver(([entry]) => {
      inView = entry?.isIntersecting ?? true;
      wake();
    });
    io.observe(card);
    const onVisibility = () => wake();
    document.addEventListener("visibilitychange", onVisibility);
    card.addEventListener("pointermove", onMove);
    card.addEventListener("pointerleave", onLeave);
    card.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    wake();

    return () => {
      cancelAnimationFrame(raf);
      engine.current = null;
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      card.removeEventListener("pointermove", onMove);
      card.removeEventListener("pointerleave", onLeave);
      card.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [seed, crewKey]);

  const pokeRandom = () => engine.current?.poke(Math.floor((Date.now() / 997) % SLOTS));

  const ctaClass =
    "inline-flex h-11 w-fit cursor-pointer items-center rounded-full bg-foreground px-5 text-[15px] font-semibold text-background outline-none transition-[background-color,transform] duration-[160ms] ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-2 active:scale-[0.97] [@media(hover:hover)]:hover:bg-foreground/85";

  return (
    <section
      ref={cardRef}
      className={cn("@container relative isolate flex min-h-[26rem] w-full touch-pan-y flex-col overflow-hidden rounded-[28px] bg-surface-2 p-8 select-none sm:p-10", className)}
      {...props}
    >
      {/* On a narrow card the copy wraps before the coin line instead of running over the coins. */}
      {children ? (
        <div className="pointer-events-none relative z-[60] flex flex-1 flex-col [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_input]:select-text [&_label]:pointer-events-auto">
          {children}
        </div>
      ) : (
        <div className="relative z-[60] flex max-w-[min(22rem,60cqw)] flex-col gap-4">
          <h1 className="text-[clamp(2.5rem,5.5vw,4rem)] leading-[1.02] font-semibold tracking-[-0.025em] text-balance text-foreground">{title}</h1>
          <p className="text-[15px] leading-relaxed text-text-secondary">{description}</p>
          {cta ? (
            cta.href !== undefined ? (
              <a href={cta.href} onClick={cta.onClick} className={cn(ctaClass, "mt-2")}>
                {cta.label}
              </a>
            ) : (
              <button type="button" onClick={cta.onClick} className={cn(ctaClass, "mt-2")}>
                {cta.label}
              </button>
            )
          ) : null}
        </div>
      )}

      <div aria-hidden="true" className="absolute inset-0">
        {slots.map((slot, i) => {
          const agent = crew[slot.agent % crew.length];
          const rim = shade(agent.color, 0.68);
          return (
            <div
              key={i}
              data-coin={i}
              ref={(el) => {
                coinRefs.current[i] = el;
              }}
              className="absolute top-0 left-0 cursor-grab opacity-0 active:cursor-grabbing"
              style={{ width: "var(--coin)", height: "var(--coin)", willChange: "transform" }}
            >
              {Array.from({ length: RIM }, (_, k) => (
                <span
                  key={k}
                  className="absolute inset-0 rounded-full"
                  style={{ background: k === RIM - 1 ? shade(agent.color, 0.5) : rim, transform: `translate(calc(var(--rx) * ${RIM - k}), calc(var(--ry) * ${RIM - k}))` }}
                />
              ))}
              <span className="absolute inset-0 overflow-hidden rounded-full" style={{ background: agent.color }}>
                <CoinFace mood={slot.mood} ink={faceInk(agent.color)} />
              </span>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={pokeRandom}
        className="sr-only z-[70] cursor-pointer rounded-full bg-background px-4 py-2 text-[13px] font-semibold text-foreground focus:not-sr-only focus:absolute focus:right-5 focus:bottom-5 focus:ring-2 focus:ring-ring"
      >
        Poke a coin
      </button>
    </section>
  );
}
