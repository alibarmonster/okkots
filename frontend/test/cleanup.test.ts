// Task 16 guards: the X/Twitch-era surfaces are gone.
import { existsSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/font/local", () => ({
  default: (options: { variable: string }) => ({ variable: options.variable, style: {} }),
}));

import Page from "../app/page";
import OverlayPage from "../app/overlay/[platform]/[handle]/page";
import * as registry from "../lib/registry";
import { stubLandingDom } from "./jsdom-landing";

beforeAll(() => stubLandingDom());
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("social identity cleanup", () => {
  it("the social gift route is gone", () => {
    expect(existsSync(path.join(process.cwd(), "app/gift"))).toBe(false);
  });

  it("the registry no longer exports a local username store", () => {
    for (const name of ["registerUsername", "getCreatorProfile", "isRegisteredUsername", "resetRegistryForTests"]) {
      expect(name in registry).toBe(false);
    }
  });

  it("the landing page makes no social-login claims", () => {
    render(createElement(Page));
    expect(document.body.textContent).not.toMatch(/social login|X or Twitch|Twitch login|Twitch account/i);
  });

  it("the overlay 404s for non-okkots platforms", async () => {
    await expect(
      OverlayPage({ params: Promise.resolve({ platform: "x", handle: "alice" }) }),
    ).rejects.toMatchObject({ digest: expect.stringMatching(/;404$/) });
  });

  it("the overlay renders for the okkots platform", async () => {
    await expect(
      OverlayPage({ params: Promise.resolve({ platform: "okkots", handle: "alice" }) }),
    ).resolves.toBeDefined();
  });
});
