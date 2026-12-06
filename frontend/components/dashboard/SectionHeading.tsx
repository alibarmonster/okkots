import type { ReactNode } from "react";

export interface SectionHeadingProps {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  id?: string;
  className?: string;
}

/** Studio section header with optional right-aligned mono metadata or action link. */
export function SectionHeading({
  title,
  meta,
  action,
  id,
  className = "",
}: SectionHeadingProps) {
  return (
    <div className={`mb-4 flex flex-wrap items-baseline justify-between gap-2 px-1 ${className}`.trim()}>
      <h2 id={id} className="display text-[26px] leading-tight break-words text-ink">
        {title}
      </h2>
      <div className="flex items-baseline gap-3">
        {meta ? <span className="rounded-full bg-card px-3 py-1 font-mono text-xs text-text-secondary">{meta}</span> : null}
        {action}
      </div>
    </div>
  );
}
