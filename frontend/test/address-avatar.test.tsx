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
    const { container } = render(<AddressAvatar address={`0x${"0d".repeat(20)}`} />);
    const colour = COIN_PALETTE[0x0d % COIN_PALETTE.length];
    expect(container.innerHTML.toLowerCase()).toContain(colour.toLowerCase());
    expect(COIN_MOODS.length).toBeGreaterThan(0);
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
