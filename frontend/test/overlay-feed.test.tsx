// OverlayFeed behaviour per Task 33: the OBS source counts pending and
// claimed gifts in separate figures, a refunded gift lands in neither
// figure nor the total, and a dropped indexer socket shows the reconnect
// banner instead of a blank frame. The WebSocket is a stubbed Envio-style
// subscription socket so no indexer is touched.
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

/** Minimal Envio subscription socket: records sends, replays next frames. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.onclose?.();
  }

  emitGifts(gifts: GiftJson[]) {
    this.onmessage?.({
      data: JSON.stringify({ type: "next", payload: { data: { GiftEntity: gifts } } }),
    });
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
    act(() => ws.onopen?.());
    expect(ws.sent[0]).toContain("start-subscription");
    expect(ws.sent[0]).toContain(`0x${"a".repeat(64)}`);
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

  it("shows the reconnect banner when the socket drops", () => {
    render(<OverlayFeed platform="x" handle="streamer" handleHash={`0x${"a".repeat(64)}`} />);
    const ws = FakeWebSocket.instances.at(-1)!;
    act(() => ws.emitGifts([gift("1", "PENDING", "0xaaa", 10)]));

    act(() => ws.close());

    expect(screen.getByText(/reconnecting/)).toBeTruthy();
  });
});
