import type { CSSProperties } from "react";

export interface SplitHeadingProps {
  as?: "h1" | "h2";
  lines: string[];
  className?: string;
  baseDelay?: number;
  total?: number;
  /** Extra classes per line, by index, e.g. to colour the punchline. */
  lineClassNames?: string[];
}

/**
 * Splits display lines into individually masked words that rise cleanly on entrance
 * with shrinking (ease-out) stagger gaps. Keeps the plain string in `.sr-only` for
 * screen readers and accessible-name queries.
 */
export function SplitHeading({
  as: Tag = "h2",
  lines,
  className,
  baseDelay = 150,
  total = 420,
  lineClassNames = [],
}: SplitHeadingProps) {
  const wordsPerLine = lines.map((line) => line.trim().split(/\s+/).filter(Boolean));
  const totalWords = wordsPerLine.reduce((acc, words) => acc + words.length, 0);
  let cursor = 0;

  return (
    <Tag className={className}>
      <span className="sr-only">{lines.join(" ")}</span>
      <span aria-hidden="true" className="block">
        {wordsPerLine.map((words, lineIndex) => (
          <span key={lineIndex} className={lineClassNames[lineIndex] ? `block ${lineClassNames[lineIndex]}` : "block"}>
            {words.map((word, wordIndex) => {
              const i = cursor++;
              const t = totalWords > 1 ? i / (totalWords - 1) : 0;
              const d = Math.round(baseDelay + total * (1 - (1 - t) ** 2));
              return (
                <span key={`${lineIndex}-${wordIndex}`}>
                  {wordIndex > 0 ? " " : null}
                  <span className="-mt-[0.08em] -mb-[0.16em] inline-block overflow-hidden pt-[0.08em] pb-[0.16em] align-top">
                    <span className="split-word" style={{ "--d": `${d}ms` } as CSSProperties}>
                      {word}
                    </span>
                  </span>
                </span>
              );
            })}
          </span>
        ))}
      </span>
    </Tag>
  );
}
