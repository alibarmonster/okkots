/** Shared okkots coin look: the mascot face, mood list, colour palette and rim shading. */

export type CoinMood = "happy" | "grin" | "wink" | "sleepy" | "squint" | "surprised" | "meh" | "sad" | "cool" | "shy";

export const COIN_MOODS: CoinMood[] = ["happy", "grin", "wink", "sleepy", "squint", "surprised", "meh", "sad", "cool", "shy"];
export const COIN_PALETTE = ["#e0115f", "#ffc917", "#e4d9fb", "#ff5b24", "#b5e0f2", "#ff6fa3", "#b8a3f5", "#fff3df"];
export const INK = "#26172e";

/** The face, drawn in a -50…50 box. The eyes group is moved and blinked by the loop. */
export function CoinFaceArt({ mood, ink = INK }: { mood: CoinMood; ink?: string }) {
  const eyes = (() => {
    switch (mood) {
      case "grin":
        return <path d="M-19 2q5-8 10 0M9 2q5-8 10 0" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />;
      case "wink":
        return (
          <>
            <circle cx="-13" cy="0" r="5" fill={ink} />
            <path d="M8 2q5-7 10 0" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />
          </>
        );
      case "sleepy":
        return <path d="M-19 0q6 5 12 0M7 0q6 5 12 0" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />;
      case "squint":
        return <path d="M-19-5l9 5-9 5M19-5l-9 5 9 5" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
      case "surprised":
        return (
          <>
            <circle cx="-14" cy="0" r="12" fill="#ffffff" />
            <circle cx="14" cy="0" r="12" fill="#ffffff" />
            <circle cx="-14" cy="0" r="6.5" fill={INK} />
            <circle cx="14" cy="0" r="6.5" fill={INK} />
            <circle cx="-12" cy="-2.5" r="2" fill="#ffffff" />
            <circle cx="16" cy="-2.5" r="2" fill="#ffffff" />
          </>
        );
      case "cool":
        return <path d="M-24-5h48v4q0 9-10 9h-6q-6 0-8-6-2 6-8 6h-6q-10 0-10-9z" fill={ink} />;
      default:
        // Googly eyes: the brand's signature look.
        return (
          <>
            <circle cx="-13" cy="0" r="10.5" fill="#ffffff" />
            <circle cx="13" cy="0" r="10.5" fill="#ffffff" />
            <circle cx="-12" cy={mood === "sad" ? 3 : 1} r="5.5" fill={INK} />
            <circle cx="14" cy={mood === "sad" ? 3 : 1} r="5.5" fill={INK} />
            <circle cx="-10.5" cy={mood === "sad" ? 1 : -1} r="1.8" fill="#ffffff" />
            <circle cx="15.5" cy={mood === "sad" ? 1 : -1} r="1.8" fill="#ffffff" />
          </>
        );
    }
  })();
  const mouth = (() => {
    switch (mood) {
      case "grin":
      case "squint":
        return <path d="M-14 12h28q0 15-14 15t-14-15z" fill={ink} />;
      case "sleepy":
      case "shy":
        return <path d="M-5 17q5 4 10 0" stroke={ink} strokeWidth="3.5" fill="none" strokeLinecap="round" />;
      case "surprised":
        return <ellipse cx="0" cy="19" rx="5.5" ry="7" fill={ink} />;
      case "meh":
        return <path d="M-9 18h18" stroke={ink} strokeWidth="4" strokeLinecap="round" />;
      case "sad":
        return <path d="M-10 22q10-9 20 0" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />;
      case "cool":
        return <path d="M-8 18q9 5 16-3" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />;
      default:
        return <path d="M-12 14q12 12 24 0" stroke={ink} strokeWidth="4" fill="none" strokeLinecap="round" />;
    }
  })();
  const blush = mood === "happy" || mood === "shy" || mood === "grin";
  return (
    <>
      <circle r="44" fill="none" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="3" />
      <path d="M-30-22a38 38 0 0118-14" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="5" strokeLinecap="round" fill="none" />
      <g transform="translate(0 -6)">
        <g data-eyes="">{eyes}</g>
      </g>
      {blush ? (
        <>
          <ellipse cx="-24" cy="12" rx="6" ry="3.5" fill="#ff5e8a" opacity="0.45" />
          <ellipse cx="24" cy="12" rx="6" ry="3.5" fill="#ff5e8a" opacity="0.45" />
        </>
      ) : null}
      {mouth}
    </>
  );
}

/** The face as a standalone absolutely-filling SVG (used by the landing crew). */
export function CoinFace({ mood, ink = INK }: { mood: CoinMood; ink?: string }) {
  return (
    <svg viewBox="-50 -50 100 100" className="absolute inset-0 size-full" aria-hidden="true">
      <CoinFaceArt mood={mood} ink={ink} />
    </svg>
  );
}

export const shade = (hex: string, k: number) => {
  const n = Number.parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * k));
  return `rgb(${c.join(",")})`;
};

export const faceInk = (hex: string) => {
  const n = Number.parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum < 0.35 ? "#fff3df" : INK;
};

