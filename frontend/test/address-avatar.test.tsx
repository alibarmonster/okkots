import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AddressAvatar } from "../lib/web3/icons";
import { COIN_PALETTE, COIN_MOODS } from "../components/brand/coin-face";

afterEach(cleanup);

// useId differs per render, so compare with the generated ids stripped.
const markup = (address: string, size?: number) => {
  const { container } = render(<AddressAvatar address={address} size={size} />);
  return container.innerHTML.replace(/(url\(#|id=")[^")]*/g, "$1");
};

const A = `0x${"a1".repeat(20)}`;
const B = `0x${"07".repeat(20)}`;

describe("AddressAvatar coin", () => {
  it("draws the same coin for the same address", () => {
    expect(markup(A)).toBe(markup(A.toUpperCase().replace("0X", "0x")));
  });

  it("derives colour from byte 0 and mood from byte 1", () => {
    // byte0 0x0d -> palette[5]; byte1 0x03 -> COIN_MOODS[3] = sleepy (closed-eye arcs, no googly whites)
    const { container } = render(<AddressAvatar address={`0x0d03${"00".repeat(18)}`} />);
    const html = container.innerHTML.toLowerCase();
    expect(COIN_MOODS[3]).toBe("sleepy");
    expect(html).toContain(COIN_PALETTE[0x0d % COIN_PALETTE.length].toLowerCase());
    expect(html).toContain("m-19 0q6 5 12 0");
    expect(html).not.toContain('r="10.5"');
    // byte1 0x00 -> happy (googly eyes)
    const { container: c2 } = render(<AddressAvatar address={`0x0d00${"00".repeat(18)}`} />);
    expect(c2.innerHTML).toContain('r="10.5"');
  });

  it("gives different addresses a different colour or mood", () => {
    expect(markup(A)).not.toBe(markup(B));
  });

  it("renders at the given size, hidden from assistive tech", () => {
    const { container } = render(<AddressAvatar address={A} size={40} />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("40");
    expect(svg.getAttribute("height")).toBe("40");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
  });
});
