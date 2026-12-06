"use client";
// The brand's eyes: one white eye whose pupil follows the pointer and blinks, and the
// okkots wordmark whose two o's are those eyes. Client-only (pointer tracking).
import { useEffect, useRef, type CSSProperties } from "react";

import { cn } from "@/lib/utils";

// One shared pointer for every eye on the page, so a hundred eyes cost one listener.
const pointer = { x: -1, y: -1, listeners: new Set<() => void>() };
let bound = false;
function bindPointer() {
  if (bound || typeof window === "undefined") return;
  bound = true;
  window.addEventListener(
    "pointermove",
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.listeners.forEach((fn) => fn());
    },
    { passive: true },
  );
}

export interface EyeProps {
  /** Eye diameter as a CSS length. @default "0.7em" */
  size?: string;
  /** Outline the white so it reads on light grounds. */
  outlined?: boolean;
  /** Blink offset so a pair never blinks in lockstep with the next pair. */
  blinkDelay?: number;
  className?: string;
}

/** A white eye whose pupil follows the pointer and blinks now and then. */
export function Eye({ size = "0.7em", outlined = false, blinkDelay = 0, className }: EyeProps) {
  const eye = useRef<HTMLSpanElement>(null);
  const pupil = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    bindPointer();
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = eye.current;
        const p = pupil.current;
        if (!el || !p || pointer.x < 0) return;
        const r = el.getBoundingClientRect();
        const dx = pointer.x - (r.left + r.width / 2);
        const dy = pointer.y - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, d / 240) * r.width * 0.2;
        p.style.transform = `translate(${(dx / d) * reach}px, ${(dy / d) * reach}px)`;
      });
    };
    pointer.listeners.add(look);
    return () => {
      pointer.listeners.delete(look);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <span
      ref={eye}
      aria-hidden="true"
      className={cn(
        "blink relative inline-grid shrink-0 place-items-center rounded-full bg-white align-middle",
        outlined && "ring-[0.07em] ring-ink ring-inset",
        className,
      )}
      style={{ width: size, height: size, "--d": `${blinkDelay}ms` } as CSSProperties}
    >
      <span
        ref={pupil}
        className="relative block rounded-full bg-ink transition-transform duration-150 ease-out"
        style={{ width: "48%", height: "48%", transform: "translate(8%, -10%)" }}
      >
        <span className="absolute top-[16%] left-[20%] block size-[30%] rounded-full bg-white" />
      </span>
    </span>
  );
}

export interface WordmarkProps {
  /** Accessible name. @default "okkots" */
  label?: string;
  /** Letters in cream for dark grounds, plum for light ones. @default "dark" */
  on?: "dark" | "light";
  className?: string;
}

/** The okkots wordmark: chunky lowercase letters whose two o's are watching you. */
export function Wordmark({ label = "okkots", on = "light", className }: WordmarkProps) {
  const letters = "okkots".split("");
  return (
    <span className={cn("display inline-flex items-center leading-none", on === "dark" ? "text-paper" : "text-ink", className)}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="inline-flex items-center gap-[0.02em]">
        {letters.map((ch, i) =>
          ch === "o" ? (
            <Eye key={i} size="0.62em" outlined={on === "light"} blinkDelay={i * 90} className="mx-[0.03em] translate-y-[0.06em]" />
          ) : (
            <span key={i}>{ch}</span>
          ),
        )}
      </span>
    </span>
  );
}

