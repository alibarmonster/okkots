"use client";

import { useRef } from "react";
import { useInView, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export interface ProcessStep {
  n: string;
  k: string;
  meta: string;
  body: string;
}

/** Three-step sequence whose continuous azure rule and nodes draw in order on scroll. */
export function ProcessSteps({ steps }: { steps: ProcessStep[] }) {
  const ref = useRef<HTMLOListElement>(null);
  const reduceMotion = useReducedMotion();
  const inView = useInView(ref, { once: true, margin: "0px 0px -15% 0px" });
  const on = Boolean(reduceMotion) || inView;

  return (
    <ol ref={ref} className="grid gap-14 md:grid-cols-3 md:gap-0">
      {steps.map((step, i) => (
        <li key={step.n} className="relative pt-10 md:pr-10">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-px bg-line" />
          <span
            aria-hidden="true"
            style={{ transitionDelay: reduceMotion ? "0ms" : `${i * 500}ms` }}
            className={cn(
              "absolute inset-x-0 top-0 h-px origin-left bg-azure transition-transform duration-500 ease-linear motion-reduce:transition-none",
              on ? "scale-x-100" : "scale-x-0",
            )}
          />
          <span
            aria-hidden="true"
            style={{ transitionDelay: reduceMotion ? "0ms" : `${i * 500}ms` }}
            className={cn(
              "absolute -top-1 left-0 size-[9px] border transition-colors duration-200 ease-out motion-reduce:transition-none",
              on ? "border-azure bg-azure" : "border-ink/20 bg-paper",
            )}
          />
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground">
                {step.n}
              </span>
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-azure-600">
                {step.meta}
              </span>
            </div>
            <h3 className="mt-6 text-3xl font-medium tracking-[-0.035em] text-ink">{step.k}</h3>
            <p className="mt-4 max-w-xs text-[15px] leading-relaxed text-muted-foreground">
              {step.body}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
