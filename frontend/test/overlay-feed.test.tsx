// OverlayFeed behaviour per Task 33: the OBS source counts pending and
// claimed gifts in separate figures, a refunded gift lands in neither
// figure nor the total, and a dropped indexer socket shows the reconnect
// banner instead of a blank frame. The WebSocket is a stubbed Hasura
// graphql-transport-ws socket so no indexer is touched.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import OverlayFeed from "../components/OverlayFeed";

/** One GiftEntity row as the indexer's GraphQL subscription delivers it. */
interface GiftJson {
  id: string;
  status: "PENDING" | "CLAIMED" | "REFUNDED";
  sender: string;
  costBasisUSD: string;
  cardTheme: string;
  message: string;
}

/** One GifterStats row as the subscription delivers it. */
interface StatsJson {
  id: string;
  sender: string;
  giftCount: number;
  costBasisUSDTotal: string;
}

/** Leaderboard row with `totalUSD` dollars of lifetime deposit basis. */
function stats(id: string, sender: string, giftCount: number, totalUSD: number): StatsJson {
  return { id, sender, giftCount, costBasisUSDTotal: String(BigInt(Math.round(totalUSD * 1e8))) };
}

/** Gift with `basisUSD` dollars in the schema's raw 8-decimal units. */
function gift(id: string, status: GiftJson["status"], sender: string, basisUSD: number): GiftJson {
  return {
    id,
    status,
    sender,
    costBasisUSD: String(BigInt(Math.round(basisUSD * 1e8))),
    cardTheme: "stonks",
    message: `gm ${id}`,
  };
}

/** Minimal graphql-transport-ws socket: records sends, replays next frames. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  protocols: string | string[] | undefined;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.onclose?.();
  }

  /** Replies like Hasura: `connection_ack` after `connection_init`. */
  ack() {
    this.onmessage?.({ data: JSON.stringify({ type: "connection_ack" }) });
  }

  emitGifts(gifts: GiftJson[]) {
    this.onmessage?.({
      data: JSON.stringify({ id: "gifts", type: "next", payload: { data: { GiftEntity: gifts } } }),
    });
  }

  emitStats(rows: StatsJson[]) {
    this.onmessage?.({
      data: JSON.stringify({ id: "stats", type: "next", payload: { data: { GifterStats: rows } } }),
    });
  }

  emitRaw(frame: string) {
    this.onmessage?.({ data: frame });
  }

  /** Parsed frames the client sent. */
  frames(): { id?: string; type: string; payload?: { query?: string } }[] {
    return this.sent.map((f) => JSON.parse(f));
  }
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  process.env.NEXT_PUBLIC_INDEXER_WS = "ws://indexer.local/v1/graphql";
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_INDEXER_WS;
});

describe("OverlayFeed", () => {
  it("shows the connecting state, then renders pending and claimed as separate figures", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    expect(screen.getByText("connecting")).toBeTruthy();

    const ws = FakeWebSocket.instances.at(-1)!;
    expect(ws.protocols).toBe("graphql-transport-ws");
    act(() => ws.onopen?.());
    expect(ws.frames()).toEqual([{ type: "connection_init", payload: {} }]);
    // nothing is subscribed until the server acknowledges the connection
    act(() => ws.ack());
    const [, gifts, stats] = ws.frames();
    expect(gifts).toMatchObject({ id: "gifts", type: "subscribe" });
    expect(stats).toMatchObject({ id: "stats", type: "subscribe" });
    // Hasura allows one root field per subscription, in `where/_eq` syntax
    expect(gifts.payload!.query).toContain(`GiftEntity(where: { handleHash: { _eq: "0x${"a".repeat(64)}" } })`);
    expect(gifts.payload!.query).not.toContain("GifterStats");
    expect(stats.payload!.query).toContain(`GifterStats(where: { handleHash: { _eq: "0x${"a".repeat(64)}" } })`);
    expect(stats.payload!.query).not.toContain("GiftEntity");
    for (const f of [gifts, stats]) expect(f.payload!.query).not.toMatch(/filter:|equal:|Bytes!/);
    act(() => ws.emitGifts([gift("1", "PENDING", "0xaaa", 10), gift("2", "CLAIMED", "0xbbb", 20)]));

    expect(screen.getByText("pending")).toBeTruthy();
    expect(screen.getByText("claimed")).toBeTruthy();
    expect(screen.getByText("$10.00")).toBeTruthy();
    expect(screen.getByText("$20.00")).toBeTruthy();
    expect(screen.queryByText("connecting")).toBeNull();
  });

  it("counts a refunded gift in neither figure nor the total", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    act(() =>
      ws.emitGifts([
        gift("1", "PENDING", "0xaaa", 10),
        gift("2", "CLAIMED", "0xbbb", 20),
        gift("3", "REFUNDED", "0xccc", 40),
      ]),
    );

    expect(screen.getByText("pending")).toBeTruthy();
    expect(screen.getByText("claimed")).toBeTruthy();
    expect(screen.getByText("$10.00")).toBeTruthy();
    expect(screen.getByText("$20.00")).toBeTruthy();
    expect(screen.getByText("$30.00")).toBeTruthy();
    expect(screen.queryByText("$40.00")).toBeNull();
  });

  it("ranks the GifterStats leaderboard by total basis, unsorted rows and all", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    act(() => ws.emitGifts([gift("1", "PENDING", "0xaaa", 10)]));

    const alice = "0xaaaa00000000000000000000000000000000aaaa";
    const bob = "0xbbbb00000000000000000000000000000000bbbb";
    // alice arrives first but bob gifted more: the panel must re-rank
    act(() =>
      ws.emitStats([stats("s1", alice, 3, 50), stats("s2", bob, 1, 100)]),
    );

    const items = screen.getAllByRole("listitem");
    const board = items.filter((li) => li.textContent?.startsWith("#"));
    expect(board).toHaveLength(2);
    expect(board[0].textContent).toContain("0xbbbb…bbbb");
    expect(board[0].textContent).toContain("$100.00");
    expect(board[1].textContent).toContain("0xaaaa…aaaa");
    expect(board[1].textContent).toContain("$50.00");
    // the legacy single top-gifter line yields to the full leaderboard
    expect(screen.queryByText(/Top gifter /)).toBeNull();
  });

  it("alerts only on gifts arriving after the history replay, then auto-dismisses", () => {
    // only timeout is faked: faking setImmediate would strand React's
    // scheduler callbacks past the test environment's teardown
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
      const ws = FakeWebSocket.instances.at(-1)!;

      // the history replay is the existing portfolio, not a live moment
      act(() => ws.emitGifts([gift("1", "PENDING", "0xaaa", 10)]));
      expect(screen.queryByText(/New gift/)).toBeNull();

      act(() => ws.emitGifts([gift("2", "PENDING", "0xbbb", 25)]));
      expect(screen.getByText(/New gift/)).toBeTruthy();

      // a replayed frame for the same gift never alerts twice
      act(() => ws.emitGifts([gift("2", "PENDING", "0xbbb", 25)]));
      expect(screen.getAllByText(/New gift/)).toHaveLength(1);

      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(screen.queryByText(/New gift/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the reconnect banner when the socket drops", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    act(() => ws.emitGifts([gift("1", "PENDING", "0xaaa", 10)]));

    act(() => ws.close());

    expect(screen.getByText(/reconnecting/)).toBeTruthy();
  });

  it("answers ping with pong", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    act(() => ws.emitRaw(JSON.stringify({ type: "ping" })));
    expect(ws.frames().at(-1)).toEqual({ type: "pong" });
  });

  it("shows a subscription error delivered as a graphql-transport-ws error array", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    act(() =>
      ws.emitRaw(
        JSON.stringify({ id: "gifts", type: "error", payload: [{ message: "field 'nope' not found" }] }),
      ),
    );
    expect(screen.getByText(/indexer error: field 'nope' not found/)).toBeTruthy();
  });

  it("keeps numeric precision when Hasura sends numeric columns as bare JSON numbers", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    // Hasura may send numeric columns as bare JSON numbers, not strings
    act(() =>
      ws.emitRaw(
        '{"id":"gifts","type":"next","payload":{"data":{"GiftEntity":[{"id":"1","status":"PENDING","sender":"0xaaa","costBasisUSD":1000000000,"cardTheme":"stonks","message":"gm"}]}}}',
      ),
    );
    expect(screen.getAllByText("$10.00").length).toBeGreaterThan(0);
  });
});
