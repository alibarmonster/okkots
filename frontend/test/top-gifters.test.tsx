// TopGifters behaviour (F3): ranks indexer rows by total deposit cost
// basis even when they arrive unsorted, shows gift counts, and surfaces
// an honest notice when the indexer is missing or fails — never zeros.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TopGifters from "../components/TopGifters";

const HASH = `0x${"a".repeat(64)}` as const;
const ALICE = "0xaaaa00000000000000000000000000000000aaaa";
const BOB = "0xbbbb00000000000000000000000000000000bbbb";

function row(id: string, sender: string, giftCount: number, totalUSD: number) {
  return { id, sender, giftCount, costBasisUSDTotal: String(BigInt(Math.round(totalUSD * 1e8))) };
}

function okFetch(rows: unknown[]) {
  return vi.fn(async () =>
    new Response(JSON.stringify({ data: { GifterStats: rows } }), { status: 200 }),
  );
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://indexer.local/v1/graphql";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_INDEXER_HTTP;
});

describe("TopGifters", () => {
  it("ranks by total basis and shows gift counts", async () => {
    vi.stubGlobal("fetch", okFetch([row("s1", ALICE, 3, 50), row("s2", BOB, 1, 100)]));

    await act(async () => {
      render(<TopGifters handleHash={HASH} />);
    });

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("0xbbbb…bbbb");
    expect(items[0].textContent).toContain("$100.00");
    expect(items[0].textContent).toContain("1 gift");
    expect(items[1].textContent).toContain("0xaaaa…aaaa");
    expect(items[1].textContent).toContain("$50.00");
    expect(items[1].textContent).toContain("3 gifts");
  });

  it("renders nothing extra for a handle with no stats", async () => {
    vi.stubGlobal("fetch", okFetch([]));
    const { container } = render(<TopGifters handleHash={HASH} />);
    await act(async () => {});
    expect(container.querySelector("ol")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a notice instead of zeros when the indexer fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 500 })),
    );

    await act(async () => {
      render(<TopGifters handleHash={HASH} />);
    });

    expect(screen.getByRole("alert").textContent).toContain("leaderboard unavailable");
  });

  it("shows a notice when the indexer is not configured", async () => {
    delete process.env.NEXT_PUBLIC_INDEXER_HTTP;

    await act(async () => {
      render(<TopGifters handleHash={HASH} />);
    });

    expect(screen.getByRole("alert").textContent).toContain("NEXT_PUBLIC_INDEXER_HTTP");
  });
});
