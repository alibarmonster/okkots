// Gift-card theme art: one small illustrated scene per card theme, drawn as SVG in the
// brand palette with the googly-eyed coin as the recurring character. Used as the
// thumbnail in the theme picker and as the live card preview in the gift widget.
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const C = {
  plum: "#26172e",
  deep: "#170d1c",
  cream: "#fff3df",
  cream2: "#fde7c4",
  pink: "#e0115f",
  pinkL: "#ff6fa3",
  yellow: "#ffc917",
  lilac: "#e4d9fb",
  lilacD: "#b8a3f5",
  violet: "#5b34e6",
  sky: "#b5e0f2",
  orange: "#ff5b24",
  green: "#0f7a37",
  white: "#ffffff",
};

export interface ThemeMeta {
  /** Theme string sent on chain. */
  id: string;
  /** Display name. */
  label: string;
  /** One-line mood. */
  blurb: string;
  /** Card ground and the text colour that reads on it. */
  ground: string;
  ink: string;
}

export const THEME_META: Record<string, ThemeMeta> = {
  stonks: { id: "stonks", label: "Stonks", blurb: "Line goes up.", ground: C.yellow, ink: C.plum },
  rocket: { id: "rocket", label: "Rocket", blurb: "Strapped in for liftoff.", ground: C.plum, ink: C.cream },
  midnight: { id: "midnight", label: "Midnight", blurb: "Hold it while you sleep.", ground: C.deep, ink: C.cream },
  "diamond hands": { id: "diamond hands", label: "Diamond hands", blurb: "Never selling.", ground: C.lilac, ink: C.plum },
  "paper hands": { id: "paper hands", label: "Paper hands", blurb: "Folds under pressure.", ground: C.cream2, ink: C.plum },
  "to the moon": { id: "to the moon", label: "To the moon", blurb: "Next stop: orbit.", ground: C.sky, ink: C.plum },
  custom: { id: "custom", label: "Your meme", blurb: "Write your own theme.", ground: C.pink, ink: C.white },
};

/** The coin character; `mood` changes its eyes. */
function Coin({ x, y, r, fill = C.yellow, mood = "open" }: { x: number; y: number; r: number; fill?: string; mood?: "open" | "sleep" | "worried" | "up" }) {
  const e = r * 0.34;
  const p = e * 0.55;
  const ey = mood === "up" ? -p * 0.5 : mood === "worried" ? p * 0.35 : 0;
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={r} fill={fill} stroke={C.plum} strokeWidth={r * 0.08} />
      <circle r={r * 0.78} fill="none" stroke={C.plum} strokeOpacity={0.18} strokeWidth={r * 0.06} />
      {mood === "sleep" ? (
        <>
          <path d={`M${-r * 0.55} ${-r * 0.05} q${e * 0.6} ${e * 0.7} ${e * 1.2} 0`} stroke={C.plum} strokeWidth={r * 0.09} fill="none" strokeLinecap="round" />
          <path d={`M${r * 0.15} ${-r * 0.05} q${e * 0.6} ${e * 0.7} ${e * 1.2} 0`} stroke={C.plum} strokeWidth={r * 0.09} fill="none" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx={-r * 0.36} cy={-r * 0.08} r={e} fill={C.white} />
          <circle cx={r * 0.36} cy={-r * 0.08} r={e} fill={C.white} />
          <circle cx={-r * 0.32} cy={-r * 0.08 + ey} r={p} fill={C.plum} />
          <circle cx={r * 0.4} cy={-r * 0.08 + ey} r={p} fill={C.plum} />
        </>
      )}
      <path
        d={mood === "worried" ? `M${-r * 0.22} ${r * 0.48} q${r * 0.22} ${-r * 0.16} ${r * 0.44} 0` : `M${-r * 0.24} ${r * 0.36} q${r * 0.24} ${r * 0.22} ${r * 0.48} 0`}
        stroke={C.plum}
        strokeWidth={r * 0.09}
        fill="none"
        strokeLinecap="round"
      />
    </g>
  );
}

function Stars({ fill, pts }: { fill: string; pts: [number, number, number][] }) {
  return (
    <>
      {pts.map(([x, y, r], i) => (
        <path key={i} d={`M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3}Z`} fill={fill} />
      ))}
    </>
  );
}

const SCENES: Record<string, ReactNode> = {
  stonks: (
    <>
      {[50, 90, 130, 170].map((y) => (
        <line key={y} x1="0" x2="320" y1={y} y2={y} stroke={C.plum} strokeOpacity="0.08" strokeWidth="2" />
      ))}
      {[[40, 150, 30], [70, 132, 34], [100, 140, 26], [130, 112, 40], [160, 96, 36], [190, 104, 30], [220, 72, 44]].map(([x, y, h], i) => (
        <rect key={i} x={x - 7} y={y} width="14" height={h} rx="3" fill={i === 2 || i === 5 ? C.pink : C.green} opacity="0.85" />
      ))}
      <path d="M20 170 L80 140 L120 150 L170 100 L210 112 L270 46" fill="none" stroke={C.plum} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M248 42 L276 40 L272 68" fill="none" stroke={C.plum} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      <Coin x={268} y={136} r={34} fill={C.cream} mood="up" />
    </>
  ),
  rocket: (
    <>
      <Stars fill={C.yellow} pts={[[40, 40, 7], [90, 150, 5], [280, 40, 6], [250, 170, 8], [150, 30, 4]]} />
      <g transform="translate(168 104) rotate(35)">
        <path d="M0 -78 C 30 -50 32 10 22 46 L -22 46 C -32 10 -30 -50 0 -78Z" fill={C.cream} stroke={C.plum} strokeWidth="5" />
        <path d="M-22 20 L-44 52 L-20 46Z M22 20 L44 52 L20 46Z" fill={C.pink} stroke={C.plum} strokeWidth="5" strokeLinejoin="round" />
        <path d="M-14 48 Q 0 96 14 48Z" fill={C.orange} />
        <path d="M-7 48 Q 0 76 7 48Z" fill={C.yellow} />
        <Coin x={0} y={-18} r={19} fill={C.yellow} mood="up" />
      </g>
    </>
  ),
  midnight: (
    <>
      <Stars fill={C.cream} pts={[[50, 50, 6], [110, 160, 4], [210, 40, 5], [290, 150, 6], [160, 80, 3], [30, 140, 3]]} />
      <circle cx="236" cy="78" r="44" fill={C.lilacD} />
      <circle cx="256" cy="62" r="40" fill={C.deep} />
      <path d="M70 186 Q 160 150 250 186Z" fill={C.plum} />
      <Coin x={150} y={140} r={36} fill={C.yellow} mood="sleep" />
      <text x="196" y="120" fill={C.lilacD} fontFamily="var(--font-display)" fontWeight="800" fontSize="20">z</text>
      <text x="212" y="104" fill={C.lilacD} fontFamily="var(--font-display)" fontWeight="800" fontSize="14">z</text>
    </>
  ),
  "diamond hands": (
    <>
      <Stars fill={C.white} pts={[[60, 50, 9], [270, 60, 7], [250, 160, 6], [70, 160, 5]]} />
      <g transform="translate(160 100)">
        <path d="M-62 -26 L-34 -58 L34 -58 L62 -26 L0 62Z" fill={C.violet} stroke={C.plum} strokeWidth="5" strokeLinejoin="round" />
        <path d="M-62 -26 L62 -26 M-34 -58 L-16 -26 L0 62 L16 -26 L34 -58 M-16 -26 L0 -58 L16 -26" fill="none" stroke={C.plum} strokeWidth="4" strokeLinejoin="round" />
        <path d="M-34 -58 L-16 -26 L-62 -26Z" fill={C.lilacD} />
        <path d="M0 -58 L16 -26 L-16 -26Z" fill={C.white} opacity="0.8" />
      </g>
      <Coin x={262} y={138} r={28} fill={C.yellow} mood="up" />
    </>
  ),
  "paper hands": (
    <>
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${70 + i * 18} ${40 + i * 10}) rotate(${-8 + i * 7})`}>
          <rect width="120" height="130" rx="6" fill={C.white} stroke={C.plum} strokeWidth="4" />
          {[24, 44, 64, 84].map((y) => (
            <line key={y} x1="16" x2="104" y1={y} y2={y} stroke={C.plum} strokeOpacity="0.2" strokeWidth="4" strokeLinecap="round" />
          ))}
        </g>
      ))}
      <path d="M210 60 L292 34 L262 104 L244 82Z" fill={C.white} stroke={C.plum} strokeWidth="4" strokeLinejoin="round" />
      <path d="M244 82 L292 34" stroke={C.plum} strokeWidth="3" />
      <path d="M206 64 C 170 90, 190 120, 150 130" fill="none" stroke={C.plum} strokeWidth="3" strokeDasharray="6 7" />
      <Coin x={262} y={152} r={28} fill={C.yellow} mood="worried" />
    </>
  ),
  "to the moon": (
    <>
      <circle cx="254" cy="64" r="44" fill={C.cream} stroke={C.plum} strokeWidth="5" />
      <circle cx="240" cy="54" r="8" fill={C.cream2} />
      <circle cx="268" cy="80" r="11" fill={C.cream2} />
      <circle cx="262" cy="44" r="5" fill={C.cream2} />
      <path d="M64 170 C 120 160, 180 130, 214 92" fill="none" stroke={C.plum} strokeWidth="4" strokeDasharray="8 9" strokeLinecap="round" />
      <Stars fill={C.white} pts={[[40, 40, 8], [130, 60, 5], [180, 170, 6]]} />
      <Coin x={74} y={150} r={32} fill={C.yellow} mood="up" />
    </>
  ),
  custom: (
    <>
      <Stars fill={C.yellow} pts={[[60, 56, 16], [250, 46, 10], [270, 150, 14], [130, 160, 8]]} />
      <Coin x={160} y={104} r={44} fill={C.yellow} mood="open" />
      <Stars fill={C.white} pts={[[214, 74, 8], [104, 120, 6]]} />
    </>
  ),
};

export interface ThemeArtProps {
  /** Theme id; anything that isn't a preset draws the custom scene. */
  theme: string;
  /** Show the theme's name on the card. @default true */
  label?: boolean;
  /** Optional line printed on the card, e.g. the gift message. */
  caption?: string;
  /** Optional corner badge, e.g. the gift amount. */
  badge?: string;
  className?: string;
}

/** An illustrated gift card for one theme. Fills its container's width (5:3). */
export function ThemeArt({ theme, label = true, caption, badge, className }: ThemeArtProps) {
  const meta = THEME_META[theme] ?? { ...THEME_META.custom, label: theme || THEME_META.custom.label };
  const scene = SCENES[theme] ?? SCENES.custom;
  return (
    <div
      className={cn("@container relative aspect-[5/3] w-full overflow-hidden rounded-[20px]", className)}
      style={{ background: meta.ground, color: meta.ink }}
    >
      <svg viewBox="0 0 320 192" className="absolute inset-0 size-full" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
        {scene}
      </svg>
      {badge ? (
        <span className="absolute top-[7%] right-[5%] rounded-full bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-ink">
          {badge}
        </span>
      ) : null}
      {label ? (
        <span className="display absolute top-[7%] left-[5%] rounded-full bg-white px-2.5 py-1 text-[13px] leading-none tracking-[-0.02em] text-ink">
          {meta.label}
        </span>
      ) : null}
      {caption ? (
        <span className="absolute bottom-[7%] left-[5%] line-clamp-2 max-w-[72%] rounded-2xl rounded-bl-sm bg-white px-3 py-1.5 text-[13px] leading-snug font-semibold text-ink shadow-[0_4px_0_-1px_rgb(38_23_46/0.2)]">
          {caption}
        </span>
      ) : null}
    </div>
  );
}
