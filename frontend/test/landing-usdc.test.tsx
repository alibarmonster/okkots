// Landing accuracy per the 2026-11-23 USDC task: the feature tabs may
// claim USDC pay only while NEXT_PUBLIC_PAY_TOKEN_ADDRESS is
// configured; with it unset the tab must not exist anywhere on the
// page. The page reads the env at module scope, so each case re-imports
// it fresh under its own environment.
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { stubLandingDom } from "./jsdom-landing";

async function renderHome() {
  const { default: Page } = await import("../app/page");
  render(<Page />);
}

beforeAll(() => stubLandingDom());
afterEach(() => {
  cleanup();
  vi.resetModules();
  delete process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS;
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing USDC claim", () => {
  it("makes no USDC claim while the pay token is unconfigured", async () => {
    await renderHome();
    expect(screen.queryByText("Pay in USDC")).toBeNull();
  });

  it("adds the pay-in-USDC tab when the pay token is configured", async () => {
    process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS = `0x${"3".repeat(40)}`;
    await renderHome();
    expect(screen.getByText("Pay in USDC")).toBeTruthy();
  });
});
