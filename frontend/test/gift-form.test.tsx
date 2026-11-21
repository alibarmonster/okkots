// GiftForm behaviour per Task 31: amount and message validation at the
// form boundary, the staleness label for feed prices ("last close" past an
// hour), and the Builder Code suffix on the deposit call data. The wallet
// is a stubbed injected provider; the feed price read is a stubbed
// escrow-lib call so no chain is touched.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import GiftForm from "../components/GiftForm";

const readFeedPrice = vi.hoisted(() => vi.fn());

vi.mock("../lib/escrow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/escrow")>()),
  readFeedPrice,
}));

const ESCROW = `0x${"1".repeat(40)}`;
const TOKEN = `0x${"a".repeat(40)}`;
const ACCOUNT = `0x${"b".repeat(40)}`;

type RequestArgs = { method: string; params?: unknown[] };

let request: ReturnType<typeof vi.fn>;

beforeEach(() => {
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  request = vi.fn(async (args: RequestArgs): Promise<unknown> =>
    args.method === "eth_requestAccounts" ? [ACCOUNT] : "0xdeadbeef",
  );
  vi.stubGlobal("ethereum", { request });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
  delete process.env.NEXT_PUBLIC_BUILDER_CODE;
});

function fillForm(overrides: { amount?: string; message?: string } = {}) {
  fireEvent.change(screen.getByLabelText("Token"), { target: { value: TOKEN } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: overrides.amount ?? "10" } });
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: overrides.message ?? "gm" } });
}

describe("GiftForm", () => {
  it("rejects an empty amount without calling the wallet", async () => {
    render(<GiftForm platform="x" handle="streamer" />);
    fillForm({ amount: "" });
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    expect(await screen.findByText("amount is required")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects a message over 280 UTF-8 bytes", async () => {
    render(<GiftForm platform="x" handle="streamer" />);
    fillForm({ message: "🎉".repeat(141) }); // 141 chars, 564 UTF-8 bytes
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    expect(await screen.findByText("message exceeds 280 bytes")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('shows "last close" for a feed over an hour old', async () => {
    readFeedPrice.mockResolvedValue({ price: 100, updatedAt: Math.floor(Date.now() / 1000) - 7200 });
    render(<GiftForm platform="x" handle="streamer" />);
    fireEvent.change(screen.getByLabelText("Token"), { target: { value: TOKEN } });
    fireEvent.click(screen.getByRole("button", { name: "Load price" }));
    expect(await screen.findByText("last close")).toBeTruthy();
  });

  it('shows "live" for a fresh feed price', async () => {
    readFeedPrice.mockResolvedValue({ price: 100, updatedAt: Math.floor(Date.now() / 1000) });
    render(<GiftForm platform="x" handle="streamer" />);
    fireEvent.change(screen.getByLabelText("Token"), { target: { value: TOKEN } });
    fireEvent.click(screen.getByRole("button", { name: "Load price" }));
    expect(await screen.findByText("live")).toBeTruthy();
    expect(screen.queryByText("last close")).toBeNull();
  });

  it("submits depositGift with the Builder Code suffix on the call data", async () => {
    process.env.NEXT_PUBLIC_BUILDER_CODE = "0xdeadbeef";
    render(<GiftForm platform="x" handle="streamer" />);
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    await waitFor(() => expect(request).toHaveBeenCalled());
    const send = request.mock.calls.find(([args]) => args.method === "eth_sendTransaction");
    expect(send).toBeDefined();
    const tx = (send![0] as RequestArgs).params![0] as { data: string; to: string };
    expect(tx.data.endsWith("deadbeef")).toBe(true);
    expect(tx.to.toLowerCase()).toBe(ESCROW);
  });
});
