// okkots brand kit: round icon badges, the starburst sticker, the scrolling pill stack and
// (re-exported from ./eye) the googly eye and wordmark. Server-safe: no hooks here, so pages
// can pass icon components straight in. Everything reads the palette tokens in globals.css.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export { Eye, Wordmark, type EyeProps, type WordmarkProps } from "./eye";

export type Tone = "pink" | "yellow" | "lilac" | "sky" | "orange" | "plum" | "cream" | "white";

/** Background + text classes per tone; every pairing passes 4.5:1 for its text. */
export const TONE: Record<Tone, string> = {
  pink: "bg-pink text-white",
  yellow: "bg-yellow text-ink",
  lilac: "bg-lilac text-ink",
  sky: "bg-sky text-ink",
  orange: "bg-orange text-ink",
  plum: "bg-ink text-paper",
  cream: "bg-paper-2 text-ink",
  white: "bg-card text-ink",
};

export interface IconBadgeProps {
  icon: LucideIcon;
  tone?: Tone;
  /** Badge diameter in px. @default 48 */
  size?: number;
  className?: string;
}

/** A round, toned badge around one icon, the brand's stand-in for 3D icon art. */
export function IconBadge({ icon: Icon, tone = "yellow", size = 48, className }: IconBadgeProps) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-grid shrink-0 place-items-center rounded-full", TONE[tone], className)}
      style={{ width: size, height: size }}
    >
      <Icon strokeWidth={2.4} style={{ width: size * 0.46, height: size * 0.46 }} />
    </span>
  );
}

export interface StarburstProps {
  children: ReactNode;
  /** @default "yellow" */
  tone?: "yellow" | "pink" | "lilac";
  /** Diameter in px. @default 132 */
  size?: number;
  className?: string;
}

const BURST_FILL = { yellow: "var(--color-yellow)", pink: "var(--color-pink)", lilac: "var(--color-lilac)" };

/** A slowly turning starburst sticker with still, readable text on top. */
export function Starburst({ children, tone = "yellow", size = 132, className }: StarburstProps) {
  const points = 16;
  const d = Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 === 0 ? 50 : 41;
    const a = (Math.PI * i) / points;
    return `${(50 + r * Math.sin(a)).toFixed(2)},${(50 - r * Math.cos(a)).toFixed(2)}`;
  }).join(" ");
  return (
    <span
      className={cn("relative inline-grid place-items-center text-center", tone === "pink" ? "text-white" : "text-ink", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 100 100" className="spin-slow absolute inset-0 size-full" aria-hidden="true">
        <polygon points={d} fill={BURST_FILL[tone]} />
      </svg>
      <span className="display relative max-w-[70%] text-[13px] leading-[1.05] tracking-[-0.02em]">{children}</span>
    </span>
  );
}

export interface Pill {
  tone: Tone;
  icon: LucideIcon;
  /** Badge tone inside the pill. */
  badge?: Tone;
  value: string;
  label: string;
}

/** A vertical column of fat stat pills that scrolls forever; pauses on hover. */
export function PillStack({ pills, className }: { pills: Pill[]; className?: string }) {
  const row = (key: string, hidden: boolean) =>
    pills.map((p, i) => (
      <li
        key={`${key}-${i}`}
        aria-hidden={hidden || undefined}
        className={cn("flex items-center gap-3 rounded-full py-2.5 pr-6 pl-2.5", TONE[p.tone])}
      >
        <IconBadge icon={p.icon} tone={p.badge ?? "white"} size={52} />
        <span className="flex min-w-0 flex-col">
          <span className="display truncate text-[28px] leading-none tracking-[-0.03em]">{p.value}</span>
          <span className="mt-1 truncate text-[12px] font-semibold opacity-85">{p.label}</span>
        </span>
      </li>
    ));
  return (
    <div className={cn("pill-column relative overflow-hidden", className)}>
      <ul className="pill-track flex flex-col gap-3 pb-3">
        {row("a", false)}
        {row("b", true)}
      </ul>
    </div>
  );
}
