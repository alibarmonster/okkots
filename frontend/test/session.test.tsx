// Task A session tests: with no app id the hook falls back to the dev
// stand-in; with a bridged Privy session it reads the linked X/Twitch
// account and the embedded wallet. No Privy SDK is loaded — the provider
// bridge is what production exercises.
import { render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Providers } from "../app/providers";
import { buildPrivySession, devSession, SessionContext, useSession } from "../lib/session";

describe("useSession", () => {
  it("falls back to the dev session with no app id", async () => {
    const session = renderHook(() => useSession({ platform: "twitch", handle: "alice" })).result.current;
    expect(session.mode).toBe("dev");
    expect(session.ready).toBe(true);
    expect(session.user).toEqual({ platform: "twitch", handle: "alice" });
    expect(await session.getAccessToken()).toBeUndefined();
  });

  it("reports no user when the dev identity is missing", () => {
    const session = renderHook(() => useSession()).result.current;
    expect(session.user).toBeNull();
  });

  it("reads the linked X account and the embedded wallet from the privy session", async () => {
    const privy = buildPrivySession({
      ready: true,
      user: {
        linkedAccounts: [
          { type: "twitter_oauth", username: "okafor" },
          { type: "wallet", walletClientType: "privy", address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" },
        ],
      },
      login: () => {},
      logout: async () => {},
      getAccessToken: async () => "token",
    });
    const session = renderHook(() => useSession(), {
      wrapper: ({ children }) => <SessionContext.Provider value={privy}>{children}</SessionContext.Provider>,
    }).result.current;
    expect(session.mode).toBe("privy");
    expect(session.user).toEqual({
      platform: "x",
      handle: "okafor",
      wallet: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    });
    await expect(session.getAccessToken()).resolves.toBe("token");
  });

  it("reads a linked Twitch account too", () => {
    const user = buildPrivySession({
      ready: true,
      user: { linkedAccounts: [{ type: "twitch_oauth", username: "rani" }] },
      login: () => {},
      logout: async () => {},
      getAccessToken: async () => null,
    }).user;
    expect(user).toEqual({ platform: "twitch", handle: "rani", wallet: undefined });
  });

  it("is never a privy session without a linked social account", () => {
    const session = buildPrivySession({
      ready: true,
      user: { linkedAccounts: [{ type: "email", address: "a@b.c" }] },
      login: () => {},
      logout: async () => {},
      getAccessToken: async () => null,
    });
    expect(session.mode).toBe("privy");
    expect(session.user).toBeNull();
  });
});

describe("Providers", () => {
  it("renders children unchanged when Privy is unconfigured", () => {
    render(
      <Providers>
        <p>child content</p>
      </Providers>,
    );
    expect(screen.getByText("child content")).toBeDefined();
  });
});

describe("devSession", () => {
  it("is labelled dev and has no token", async () => {
    const session = devSession({ platform: "x", handle: "bejo" });
    expect(session.mode).toBe("dev");
    await expect(session.getAccessToken()).resolves.toBeUndefined();
    await expect(session.login()).resolves.toBeUndefined();
  });
});
