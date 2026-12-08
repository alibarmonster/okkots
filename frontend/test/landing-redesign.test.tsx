import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { giftHref } from "../components/landing/start-gift-form";
import { stubLandingDom } from "./jsdom-landing";

async function renderHome() {
  const { default: Page } = await import("../app/page");
  render(<Page />);
}

beforeAll(() => stubLandingDom());
afterEach(() => {
  cleanup();
  vi.resetModules();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing redesign", () => {
  it("renders the coin crew hero heading, ticker marquee, and platform glyph cards", async () => {
    await renderHome();

    expect(
      screen.getByRole("heading", { level: 1, name: "Gift a stock. Not a tip." }),
    ).toBeDefined();

    expect(
      screen.getByRole("region", { name: "Tokenized stock prices on Base" }),
    ).toBeDefined();
    expect(screen.getAllByText("AAPLc").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("$231.36").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("+1.42%").length).toBeGreaterThanOrEqual(1);

    const imgs = Array.from(document.querySelectorAll("img"));
    expect(imgs.some((img) => img.getAttribute("src") === "/logos/nvidia.svg")).toBe(true);

    expect(screen.getByRole("heading", { level: 3, name: "YouTube" })).toBeDefined();
    expect(screen.getByRole("heading", { level: 3, name: "Twitch" })).toBeDefined();
    expect(screen.getByRole("heading", { level: 3, name: "Kick" })).toBeDefined();
  });

  it("renders TakeoverNav with OKKOTS brand, Open menu button, and Sign in button", async () => {
    const { SiteHeader } = await import("../components/landing/site-header");
    render(<SiteHeader />);

    expect(screen.getByRole("link", { name: "OKKOTS" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("button", { name: "Open menu" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
    expect(screen.getByRole("navigation", { name: "Main" }).className).toContain("w-[min(100%,38rem)]");
  });

  it("connects Sign in button to Privy session login", async () => {
    const login = vi.fn();
    const { buildPrivySession, SessionContext } = await import("../lib/session");
    const { SiteHeader } = await import("../components/landing/site-header");
    const session = buildPrivySession({
      ready: true,
      authenticated: false,
      user: null,
      login,
      logout: async () => {},
      getAccessToken: async () => null,
    });
    render(
      <SessionContext.Provider value={session}>
        <SiteHeader />
      </SessionContext.Provider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(login).toHaveBeenCalledTimes(1);
  });

  const signedIn = async (names: { username?: string }, logout = vi.fn(async () => {})) => {
    const { buildPrivySession, SessionContext } = await import("../lib/session");
    const { SiteHeader } = await import("../components/landing/site-header");
    const session = buildPrivySession(
      {
        ready: true,
        authenticated: true,
        user: {
          linkedAccounts: [
            { type: "email", address: "kai@example.com" },
            { type: "wallet", walletClientType: "privy", address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" },
          ],
        },
        login: () => {},
        logout,
        getAccessToken: async () => "token",
      },
      { ...names, usernameReady: true, refresh: async () => {} },
    );
    render(
      <SessionContext.Provider value={session}>
        <SiteHeader />
      </SessionContext.Provider>,
    );
    return logout;
  };

  it("shows the signed-in username and Sign out button calling Privy logout", async () => {
    const logout = await signedIn({ username: "rani" });
    expect(screen.getByRole("link", { name: "@rani" }).getAttribute("href")).toBe("/dashboard");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it("names the dashboard link Account when there is no username yet", async () => {
    await signedIn({});
    expect(screen.getByRole("link", { name: "Account" }).getAttribute("href")).toBe("/dashboard");
  });

  it("has no Dashboard item in the nav", async () => {
    await signedIn({ username: "rani" });
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  });

  it("routes a username to /[handle] without a registry lookup", () => {
    expect(giftHref("@Alice")).toEqual({ href: "/alice" });
    expect(giftHref("ab").error).toBe(
      "Usernames are 3–20 characters: lowercase letters, numbers and underscores.",
    );
  });

  it("renders CreatorGiftPage from the registry lookup", async () => {
    vi.doMock("../lib/names", () => ({
      lookupCreator: async (raw: string) =>
        raw === "alice"
          ? {
              username: "alice",
              owner: "0x00000000000000000000000000000000000000d0",
              displayName: "Alice",
              bio: "hi",
              handleHash: `0x${"ab".repeat(32)}`,
            }
          : null,
    }));
    vi.doMock("../lib/escrow", async (orig) => ({
      ...(await orig<typeof import("../lib/escrow")>()),
      readWishlist: async () => null,
      readFeedPrice: async () => 0n,
    }));
    const { default: CreatorGiftPage } = await import("../components/CreatorGiftPage");

    render(<CreatorGiftPage handle="alice" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Alice" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDefined();

    cleanup();

    render(<CreatorGiftPage handle="unregistered" />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "@unregistered is not registered on okkots" }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Enter an amount" })).toBeNull();
    vi.doUnmock("../lib/names");
    vi.doUnmock("../lib/escrow");
  });
});
