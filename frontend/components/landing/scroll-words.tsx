"use client";

import { useRef } from "react";
import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from "motion/react";

function Word({
  word,
  index,
  total,
  progress,
  muted,
}: {
  word: string;
  index: number;
  total: number;
  progress: MotionValue<number>;
  muted?: boolean;
}) {
  const start = index / total;
  const end = (index + 1) / total;
  const opacity = useTransform(progress, [start, end], [0.25, 1]);

  return (
    <motion.span
      style={{ opacity }}
      className={muted ? "text-pink-700" : "text-ink"}
    >
      {word}{" "}
    </motion.span>
  );
}

export interface ScrollWordsProps {
  lead: string;
  rest: string;
}

/** Scrubs word opacity from muted to full ink across scroll, static under reduced motion. */
export function ScrollWords({ lead, rest }: ScrollWordsProps) {
  const ref = useRef<HTMLParagraphElement>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start 0.85", "end 0.5"],
  });

  const leadWords = lead.trim().split(/\s+/);
  const restWords = rest.trim().split(/\s+/);
  const total = leadWords.length + restWords.length;

  if (reduceMotion) {
    return (
      <p
        ref={ref}
        className="font-display text-[clamp(1.9rem,3.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
      >
        <span className="text-ink">{lead}</span>{" "}
        <span className="text-pink-700">{rest}</span>
      </p>
    );
  }

  return (
    <p
      ref={ref}
      className="font-display text-[clamp(1.9rem,3.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
    >
      {leadWords.map((word, i) => (
        <Word key={`l-${i}`} word={word} index={i} total={total} progress={scrollYProgress} />
      ))}
      {restWords.map((word, i) => (
        <Word
          key={`r-${i}`}
          word={word}
          index={leadWords.length + i}
          total={total}
          progress={scrollYProgress}
          muted
        />
      ))}
    </p>
  );
}
